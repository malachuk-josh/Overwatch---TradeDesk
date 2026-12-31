// Alpaca paper trading, over plain HTTP. The address is a constant on purpose: nothing in this app can
// reach Alpaca's live-money endpoint, whatever keys are configured.
const PAPER = "https://paper-api.alpaca.markets";
const DATA = "https://data.alpaca.markets";

// Our names first, then Alpaca's own. After that, any other Alpaca-style name counts, but only when it is
// the only one of its kind, so a key is never paired with another account's secret.
const NAMES = { key: ["ALPACA_PAPER_KEY", "APCA_API_KEY_ID"], secret: ["ALPACA_PAPER_SECRET", "APCA_API_SECRET_KEY"] };
const alpacaNames = (env) => Object.keys(env).filter((name) => /alpaca|apca/i.test(name) && env[name]?.trim()).sort();

function nameOf(half, env) {
  const known = NAMES[half].find((name) => env[name]?.trim());
  if (known) return known;
  const others = alpacaNames(env).filter((name) => (half === "secret" ? /secret/i.test(name) : /key|id$/i.test(name) && !/secret/i.test(name)));
  return others.length === 1 ? others[0] : null;
}

/** The one paper account the bots share. */
export function account(env = process.env) {
  const key = nameOf("key", env), secret = nameOf("secret", env);
  return key && secret ? { key: env[key].trim(), secret: env[secret].trim() } : null;
}

/** What's missing, and the Alpaca-style names this server does see. Names only, never values. */
export const keyNames = (env = process.env) => ({
  missing: ["key", "secret"].filter((half) => !nameOf(half, env)).map((half) => NAMES[half][0]),
  similar: alpacaNames(env).slice(0, 6),
});

async function call(account, url, { method = "GET", body } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      "APCA-API-KEY-ID": account.key,
      "APCA-API-SECRET-KEY": account.secret,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a non-JSON error page */ }
  if (!res.ok) {
    throw Object.assign(new Error(`Alpaca ${res.status}: ${String(data?.message || "request failed").slice(0, 160)}`), { status: res.status });
  }
  return data;
}

const trading = (account, path, options) => call(account, `${PAPER}${path}`, options);
const orNull = (promise) => promise.catch((error) => { if (error.status === 404) return null; throw error; });

export const getClock = (account) => trading(account, "/v2/clock");
export const getAccount = (account) => trading(account, "/v2/account");
/** The account's value every five minutes since the market last opened, with the close before that as `base_value`. */
export const getHistory = (account) => trading(account, "/v2/account/portfolio/history?period=intraday")
  .catch((error) => { if (![400, 422].includes(error.status)) throw error; return trading(account, "/v2/account/portfolio/history?period=1D&timeframe=5Min"); });
export const getOrder = (account, id) => trading(account, `/v2/orders/${encodeURIComponent(id)}?nested=true`);
export const cancelOrder = (account, id) => orNull(trading(account, `/v2/orders/${encodeURIComponent(id)}`, { method: "DELETE" }))
  .catch((error) => { if (error.status !== 422) throw error; }); // 422: already finished, nothing to cancel
export const findOrder = async (account, clientId) => {
  const order = await orNull(trading(account, `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`));
  return order ? getOrder(account, order.id) : null;
};

const cents = (v) => String(Math.round(Number(v) * 100) / 100);

/** Buy contracts at the market. Options are day orders only. */
export const placeEntry = (account, t) => trading(account, "/v2/orders", {
  method: "POST",
  body: { symbol: t.contract, qty: String(t.qty), side: "buy", type: "market", time_in_force: "day", client_order_id: t.id },
});

/** The protective stop that rests at the broker. Options can't carry a target alongside it. */
export const placeStop = (account, t, clientId, qty = t.qty) => trading(account, "/v2/orders", {
  method: "POST",
  body: { symbol: t.contract, qty: String(qty), side: "sell", type: "stop", stop_price: cents(t.floor), time_in_force: "day", client_order_id: clientId },
});

export const placeClose = (account, t, qty, clientId) => trading(account, "/v2/orders", {
  method: "POST",
  body: { symbol: t.contract, qty: String(qty), side: "sell", type: "market", time_in_force: "day", client_order_id: clientId },
});

const optionQuote = (q, now) => {
  const bid = Number(q?.bp), ask = Number(q?.ap);
  return bid > 0 && ask >= bid && now - Date.parse(q.t) < 30 * 60_000 ? { bid, ask, last: (bid + ask) / 2 } : null;
};

/** Contracts near the money: [{ contract, strike, expiry, bid, ask }], for expiries between two dates. */
export async function optionChain(account, symbol, type, price, from, to, now = Date.now()) {
  const data = await call(account, `${DATA}/v1beta1/options/snapshots/${symbol}?feed=indicative&limit=1000&type=${type}&expiration_date_gte=${from}&expiration_date_lte=${to}&strike_price_gte=${(price * 0.985).toFixed(2)}&strike_price_lte=${(price * 1.015).toFixed(2)}`);
  return Object.entries(data?.snapshots || {}).flatMap(([contract, snap]) => {
    const m = contract.match(/^[A-Z]+(\d{2})(\d{2})(\d{2})[CP](\d{8})$/);
    const quote = optionQuote(snap?.latestQuote, now);
    return m && quote ? [{ contract, strike: Number(m[4]) / 1000, expiry: `20${m[1]}-${m[2]}-${m[3]}`, ...quote }] : [];
  });
}

export async function optionPrices(account, contracts, now = Date.now()) {
  if (!contracts.length) return {};
  const data = await call(account, `${DATA}/v1beta1/options/quotes/latest?feed=indicative&symbols=${contracts.join(",")}`);
  return Object.fromEntries(contracts.flatMap((c) => { const q = optionQuote(data?.quotes?.[c], now); return q ? [[c, q]] : []; }));
}

/** What Alpaca values each held contract at: { contract: { last } }. It still answers after the close, when quotes stop. */
export async function heldPrices(account) {
  const held = await trading(account, "/v2/positions");
  return Object.fromEntries((Array.isArray(held) ? held : []).filter((p) => Number(p.current_price) > 0).map((p) => [p.symbol, { last: Number(p.current_price) }]));
}

/** Live prices by symbol: { bid, ask, last }. A symbol with nothing recent is left out. */
export async function livePrices(account, symbols, now = Date.now()) {
  const q = `symbols=${symbols.join(",")}&feed=iex`;
  const [quotes, trades] = await Promise.all([
    call(account, `${DATA}/v2/stocks/quotes/latest?${q}`),
    call(account, `${DATA}/v2/stocks/trades/latest?${q}`),
  ]);
  const out = {};
  for (const symbol of symbols) {
    const quote = quotes?.quotes?.[symbol];
    const trade = trades?.trades?.[symbol];
    const last = Number(trade?.p);
    if (!(last > 0) || !(now - Date.parse(trade.t) < 20 * 60_000)) continue;
    // One exchange's quote can be empty or very wide. Then the last trade is the better price.
    const bid = Number(quote?.bp), ask = Number(quote?.ap);
    const sane = bid > 0 && ask >= bid && (ask - bid) / last < 0.003 && Math.abs((ask + bid) / 2 - last) / last < 0.005;
    out[symbol] = sane ? { bid, ask, last } : { bid: last, ask: last, last };
  }
  return out;
}

/** Regular-session 30-minute bars, oldest first, for the last `days` calendar days. */
export async function sessionBars(account, symbols, days, etOf, now = Date.now()) {
  const out = Object.fromEntries(symbols.map((s) => [s, []]));
  const start = new Date(now - days * 86_400_000).toISOString();
  let page = "";
  for (let i = 0; i < 5; i += 1) {
    const data = await call(account, `${DATA}/v2/stocks/bars?symbols=${symbols.join(",")}&timeframe=30Min&feed=iex&adjustment=split&limit=10000&start=${start}&end=${new Date(now).toISOString()}${page}`);
    for (const symbol of symbols) {
      for (const b of data?.bars?.[symbol] || []) {
        const t = Math.floor(Date.parse(b.t) / 1000);
        const et = etOf(t);
        const minute = et.hour * 60 + et.minute;
        if (minute >= 570 && minute < 960) out[symbol].push({ t, o: b.o, h: b.h, l: b.l, c: b.c });
      }
    }
    if (!data?.next_page_token) break;
    page = `&page_token=${encodeURIComponent(data.next_page_token)}`;
  }
  return out;
}

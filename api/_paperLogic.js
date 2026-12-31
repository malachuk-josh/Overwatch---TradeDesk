// The paper desk's rules, with no I/O: who trades, how big, what gets refused, and how results add up.
// Changing anything here changes the experiment, so start the record over when you do.

export const BOTS = Object.freeze({
  scalper: { name: "VIX Range scalper", kind: "rules", maxPerDay: 3 },
  jack: { name: "Jack", kind: "lead", maxPerDay: 1 },
  jesse: { name: "Uncle Jesse", kind: "lead", maxPerDay: 1 },
  mike: { name: "Cousin Mike", kind: "lead", maxPerDay: 1 },
  ptj: { name: "Coach Paul", kind: "lead", maxPerDay: 1 },
  connors: { name: "Professor Lou", kind: "lead", maxPerDay: 1 },
  coin: { name: "Coin flip", kind: "control", maxPerDay: 1 },
});

export const RULES = Object.freeze({
  bankroll: 100_000,      // each bot's own starting money; a position is never worth more than the bot has
  riskPct: 0.5,           // of the bot's equity, lost if the stop is hit
  dailyLossPct: 1.5,      // a bot stops for the day past this
  deskDailyLossPct: 0.5,    // all bots stop for the day past this, of the combined bankroll
  minStopPct: 0.2, maxStopPct: 2,
  minReward: 1, maxReward: 5,
  symbols: ["SPY", "QQQ"],
  leadsFrom: 10 * 60, leadsUntil: 12 * 60, // minutes after midnight ET
  flatBeforeClose: 40,    // minutes; runs can start 15 minutes late, so leave room
  noEntryBeforeClose: 60,
  enoughTrades: 50,       // fewer closed trades than this is too early to judge
});

export const emptyState = (now = Date.now()) => ({ version: 1, startedAt: now, checkedAt: null, paused: false, spy: null, days: {}, trades: [], notes: [] });

export const isOpen = (t) => ["submitting", "open", "closing"].includes(t.status);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

const closedOf = (state, bot) => state.trades.filter((t) => t.status === "closed" && (!bot || t.bot === bot));
export const equityOf = (state, bot) => RULES.bankroll + closedOf(state, bot).reduce((s, t) => s + t.pnl, 0);
const pnlOn = (state, day, bot) => closedOf(state, bot).filter((t) => t.day === day).reduce((s, t) => s + t.pnl, 0);

/** Why this bot may not open a trade now, or null when it may. */
export function blocked(state, bot, day) {
  if (state.paused) return "paused";
  const today = state.trades.filter((t) => t.bot === bot && t.day === day && t.status !== "void");
  if (state.trades.some((t) => t.bot === bot && isOpen(t))) return "already in a trade";
  if (today.length >= BOTS[bot].maxPerDay) return "done for the day";
  if (pnlOn(state, day, bot) <= -RULES.bankroll * RULES.dailyLossPct / 100) return "hit its daily loss limit";
  const all = Object.keys(BOTS).length * RULES.bankroll;
  if (pnlOn(state, day) <= -all * RULES.deskDailyLossPct / 100) return "the desk hit its daily loss limit";
  return null;
}

/**
 * The risk check. Takes a proposed { side, symbol, stop, target } and the live price, and returns
 * { qty, entry, risk } or { refused: reason }. Size comes only from here.
 */
export function sizeTrade(proposal, price, equity) {
  const long = proposal.side === "long";
  if (!long && proposal.side !== "short") return { refused: "no direction given" };
  if (!RULES.symbols.includes(proposal.symbol)) return { refused: "not a symbol the desk trades" };
  if (!price) return { refused: "no live price" };
  const entry = long ? price.ask : price.bid;
  const stop = Number(proposal.stop), target = Number(proposal.target);
  const dir = long ? 1 : -1;
  const risk = (entry - stop) * dir, reward = (target - entry) * dir;
  if (!(risk > 0)) return { refused: "the stop is on the wrong side of the price" };
  if (!(reward > 0)) return { refused: "the target is on the wrong side of the price" };
  const stopPct = (risk / entry) * 100;
  if (stopPct < RULES.minStopPct) return { refused: `the stop is too tight (${round(stopPct)}%)` };
  if (stopPct > RULES.maxStopPct) return { refused: `the stop is too wide (${round(stopPct)}%)` };
  if (reward / risk < RULES.minReward * 0.95) return { refused: `the reward is smaller than the risk (${round(reward / risk)} to 1)` };
  if (reward / risk > RULES.maxReward) return { refused: `the target is unrealistic for the stop (${round(reward / risk)} to 1)` };
  const qty = Math.floor(Math.min((equity * RULES.riskPct) / 100 / risk, equity / entry));
  if (qty < 1) return { refused: "too small to size" };
  return { qty, entry: round(entry), risk: round(risk * qty) };
}

/** What an account must be able to hold if every bot is fully invested on its side at once. */
export const POWER_NEEDED = Object.keys(BOTS).length * RULES.bankroll;

/** Which account a trade goes to, or why it can't. */
export function routeTrade(state, { side, symbol }, has) {
  if (side === "short" && has.b) return { account: "b" };
  const account = "a";
  const clash = state.trades.find((t) => isOpen(t) && t.account === account && t.symbol === symbol && t.side !== side);
  return clash ? { refused: `${BOTS[clash.bot].name} holds the other side of ${symbol} and there is no second paper account` } : { account };
}

/** 1-hour bars on the 9:30 grid the scalper was built on, from completed 30-minute bars. */
export function hourBars(half, etOf, nowSec) {
  const out = [];
  for (const b of half) {
    if (b.t + 1800 > nowSec) continue;
    const et = etOf(b.t);
    const slot = Math.floor((et.hour * 60 + et.minute - 570) / 60);
    const key = `${et.day}|${slot}`;
    const last = out[out.length - 1];
    if (last?.key === key) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.parts += 1; }
    else out.push({ key, slot, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, parts: 1 });
  }
  // The last hour of the day is a single half-hour bar; any other lone half is still forming.
  const tail = out[out.length - 1];
  if (tail && tail.parts === 1 && tail.slot < 6) out.pop();
  return out;
}

const DONE = new Set(["filled", "canceled", "expired", "rejected", "replaced", "done_for_day"]);
export const orderDone = (o) => DONE.has(o?.status);

/** Update a trade from its broker orders. Every exit fill counts, whichever order it came from. */
export function applyOrders(trade, entry, closes = []) {
  const filled = Number(entry.filled_qty) || 0;
  if (!filled) {
    if (orderDone(entry)) { trade.status = "void"; trade.note = `the entry was ${entry.status}`; }
    return trade;
  }
  if (!orderDone(entry)) return trade; // still filling
  trade.qty = filled;
  trade.entry = Number(entry.filled_avg_price);
  trade.entryAt = entry.filled_at || trade.entryAt || null;
  if (trade.status === "submitting") trade.status = "open";
  const legs = entry.legs || [];
  const exits = [...legs, ...closes].filter((o) => Number(o.filled_qty) > 0);
  const out = exits.reduce((s, o) => s + Number(o.filled_qty), 0);
  trade.left = Math.max(0, filled - out);
  trade.legsDone = legs.length > 0 && legs.every(orderDone);
  if (out >= filled) {
    const exit = exits.reduce((s, o) => s + Number(o.filled_qty) * Number(o.filled_avg_price), 0) / out;
    const last = exits.sort((x, y) => Date.parse(x.filled_at || 0) - Date.parse(y.filled_at || 0)).pop();
    const perShare = (exit - trade.entry) * (trade.side === "long" ? 1 : -1);
    Object.assign(trade, {
      status: "closed", exit: round(exit), exitAt: last.filled_at || null,
      how: closes.includes(last) ? "time" : last.type === "limit" ? "target" : "stop",
      pnl: round(perShare * filled), r: trade.risk ? round((perShare * filled) / trade.risk) : null,
    });
    trade.entry = round(trade.entry);
  }
  return trade;
}

/** The scoreboard. `prices` marks open trades to market. */
export function standings(state, prices = {}) {
  const spy = state.spy && prices.SPY?.last ? round((prices.SPY.last / state.spy.start - 1) * 100) : state.spy ? round((state.spy.last / state.spy.start - 1) * 100) : null;
  const rows = Object.entries(BOTS).map(([id, bot]) => {
    const closed = closedOf(state, id);
    const open = state.trades.find((t) => t.bot === id && ["open", "closing"].includes(t.status));
    const mark = open && prices[open.symbol];
    const openPnl = mark ? round((mark.last - open.entry) * open.qty * (open.side === "long" ? 1 : -1)) : 0;
    let equity = RULES.bankroll, peak = equity, drawdown = 0;
    for (const t of closed) { equity += t.pnl; peak = Math.max(peak, equity); drawdown = Math.max(drawdown, (peak - equity) / peak); }
    const wins = closed.filter((t) => t.pnl > 0).length;
    const rs = closed.map((t) => t.r).filter(Number.isFinite);
    return {
      id, name: bot.name, kind: bot.kind, trades: closed.length,
      pnl: round(equity - RULES.bankroll + openPnl), openPnl,
      returnPct: round(((equity + openPnl) / RULES.bankroll - 1) * 100),
      winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
      avgR: rs.length ? round(rs.reduce((a, b) => a + b, 0) / rs.length) : null,
      drawdownPct: round(drawdown * 100),
      early: closed.length < RULES.enoughTrades,
    };
  });
  return { spyPct: spy, rows: rows.sort((a, b) => b.pnl - a.pnl) };
}

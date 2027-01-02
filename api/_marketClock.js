// What time it is for the desk leads, and what that means for the prices in front of them. Import-only.
// The feeds stamp a price with when it was fetched, so on a holiday the last session's prices look
// current. Everything here comes from the server's own clock and the exchange calendar.
import { closesEarly, futuresOpen, holidayOn, marketSession } from "../src/marketHours.js";

const STEP = 15 * 60_000; // every open and close falls on a quarter hour
const MAX_STEPS = 7 * 96;
const CRYPTO = new Set(["BTC", "ETH"]);
const FUTURES = new Set(["ES", "NQ", "YM", "RTY", "GC", "SI", "CL", "NG", "HG", "DXY", "US10Y", "US02Y"]);

const et = (ms, options) => new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", ...options });
const dayKey = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const day = (ms) => et(ms, { weekday: "long", month: "long", day: "numeric" });
const time = (ms) => `${et(ms, { hour: "numeric", minute: "2-digit" })} ET`;
const stocksOpen = (d) => marketSession(d).label === "MARKET OPEN";

/** Whether a market is open, when it last stopped trading and when it next starts. */
function hours(isOpen, now) {
  const from = Math.floor(now / STEP) * STEP;
  const open = isOpen(new Date(now));
  let last = from, next = from + STEP;
  for (let i = 0; i < MAX_STEPS && !isOpen(new Date(last)); i += 1) last -= STEP;
  for (let i = 0; i < MAX_STEPS && !isOpen(new Date(next)); i += 1) next += STEP;
  return { open, closedAt: open ? null : last + STEP, opensAt: open ? null : next };
}

/** The state of the markets right now, with the wording the leads are given. */
export function marketClock(now = Date.now()) {
  const stocks = hours(stocksOpen, now), futures = hours(futuresOpen, now);
  const today = dayKey(now), holiday = holidayOn(today), phase = marketSession(new Date(now)).label;
  const when = (ms) => `${dayKey(ms) === today ? "today" : day(ms)} at ${time(ms)}`;
  const why = holiday ? `CLOSED all day for ${holiday}`
    : [0, 6].includes(new Date(`${today}T12:00:00Z`).getUTCDay()) ? "CLOSED for the weekend"
      : phase === "PRE-MARKET" ? "not open yet (pre-market)" : phase === "AFTER-HOURS" ? "CLOSED for the day (after-hours trading only)" : "CLOSED";
  const lines = [
    `It is ${et(now, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}, ${time(now)}.`,
    stocks.open ? `US stocks and options: OPEN${closesEarly(today) ? ", closing early today at 1:00 PM ET" : ""}.`
      : `US stocks and options: ${why}. The last session ended ${when(stocks.closedAt)}. The next one opens ${when(stocks.opensAt)}.`,
    futures.open ? "Futures (indexes, oil, gold, copper): OPEN."
      : `Futures (indexes, oil, gold, copper): CLOSED. They last traded ${when(futures.closedAt)}${holiday && dayKey(futures.closedAt) === today ? " (oil and gold can run a little later on a holiday)" : ""} and reopen ${when(futures.opensAt)}.`,
    "Crypto trades around the clock.",
    stocks.open ? "Free quotes run about 15 minutes behind, so just after the open some still show the last session."
      : `Every stock, ETF, index and VIX price, and its change, is from the session that ended ${when(stocks.closedAt)}${futures.open ? ". Only futures and crypto are moving now" : "; futures, yields and the dollar are from when they last traded"}.`,
  ];
  return { now, stocks, futures, text: lines.join("\n") };
}

/**
 * Which session a price is from, or "" when it's live. `age` (seconds) is set only on a price served from the
 * last saved copy because the feed was down: it isn't the close unless it was saved after the close.
 */
export function priceFrom(symbol, clock, age = 0) {
  const market = CRYPTO.has(symbol) ? { open: true } : FUTURES.has(symbol) ? clock.futures : clock.stocks;
  const saved = clock.now - Number(age) * 1000;
  if (Number(age) > 0 && (market.open || saved < market.closedAt + STEP)) { // quotes run 15 minutes behind
    return `saved copy from ${et(saved, { weekday: "short", month: "short", day: "numeric" })}, ${time(saved)}: the feed is down, so this is neither live nor the close`;
  }
  return market.open ? "" : `${et(market.closedAt, { weekday: "short", month: "short", day: "numeric" })} close`;
}

/** When a headline came out, and whether that was after the markets last traded. `at` is in seconds. */
export function newsTiming(at, clock) {
  const ms = Number(at) * 1000;
  if (!(ms > 0)) return {};
  const { stocks, futures } = clock;
  const after = (market) => !market.open && ms >= market.closedAt;
  const missed = after(stocks) && after(futures) ? "stocks and futures" : after(stocks) ? "stocks" : after(futures) ? "futures" : "";
  return { published: `${et(ms, { weekday: "short", month: "short", day: "numeric" })}, ${time(ms)}`, ...(missed ? { notTradedYetBy: missed } : {}) };
}

/** The app's snapshot with each price and headline dated, so nothing old can pass for live. */
export function dateSnapshot(context, clock) {
  if (!context || typeof context !== "object" || Array.isArray(context)) return context;
  const each = (list, f) => (Array.isArray(list) ? list.map((x) => (x && typeof x === "object" ? f(x) : x)) : list);
  // Sectors and VIX come from the same feed as the board, so they're as old as its oldest saved price.
  const oldest = Math.max(0, ...(Array.isArray(context.board) ? context.board : []).map((x) => Number(x?.age) || 0));
  const dated = (symbol, age = oldest) => { const from = priceFrom(symbol, clock, age); return from ? { from } : {}; };
  const out = { ...context };
  if (context.board) out.board = each(context.board, ({ age, ...x }) => ({ ...x, ...dated(x.s, age || 0) }));
  if (context.sectors) out.sectors = each(context.sectors, (x) => ({ ...x, ...dated("SPY") }));
  if (context.vix && typeof context.vix === "object") out.vix = { ...context.vix, ...dated("VIX") };
  if (context.headlines) out.headlines = each(context.headlines, ({ at, ...x }) => ({ ...x, ...newsTiming(at, clock) }));
  return out;
}

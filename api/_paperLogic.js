// The paper desk's rules, with no I/O: who trades, how big, what gets refused, and how results add up.
// Bots only buy options: a call when they expect a rise, a put when they expect a fall. They trade SPY and QQQ
// (RULES.symbols), except the Desk Swing Trader, which also trades the 20 stocks in src/swingStocks.js.
// So the most a trade can lose is the premium paid for it.
// Every trade is flat by the close except the Desk Swing Trader's, which can be held for days.
// Changing anything here changes the experiment, so start the record over when you do.

import { SWING_SYMBOLS } from "../src/swingStocks.js";

export const BOTS = Object.freeze({
  scalper: { name: "VIX Range scalper", kind: "rules", maxPerDay: 3 },
  jack: { name: "Jack", kind: "lead", maxPerDay: 1 },
  jesse: { name: "Uncle Jesse", kind: "lead", maxPerDay: 1 },
  mike: { name: "Cousin Mike", kind: "lead", maxPerDay: 1 },
  ptj: { name: "Coach Paul", kind: "lead", maxPerDay: 1 },
  connors: { name: "Professor Lou", kind: "lead", maxPerDay: 1 },
  swing: { name: "Desk Swing Trader", kind: "desk", maxPerDay: 5, maxOpen: 5 }, // all five leads weigh in, Jack decides
});

export const RULES = Object.freeze({
  bankroll: 100_000,      // each bot's own starting money
  riskPct: 2,             // of the bot's equity, lost if the premium falls to its floor
  floor: 0.5,             // a stop rests at the broker at this share of the premium paid
  daysOut: [2, 9],        // calendar days to expiry: near-term, never same-day
  maxSpreadPct: 10,       // a wider bid-ask gap is too expensive to cross
  dailyLossPct: 5,        // a bot stops for the day past this
  deskDailyLossPct: 2,    // all bots stop for the day past this, of the combined bankroll
  minStopPct: 0.2, maxStopPct: 2, // the plan's stop and target are prices of the symbol itself
  minReward: 1, maxReward: 5,
  symbols: ["SPY", "QQQ"],
  leadsFrom: 10 * 60, leadsUntil: 12 * 60, // minutes after midnight ET
  flatBeforeClose: 40,    // minutes; runs can start 15 minutes late, so leave room
  noEntryBeforeClose: 60,
  remembered: 20,         // how many of its own past trades a lead sees in full
  notebookLength: 1200,   // characters in one day's notebook entry
  notebookDays: 5,        // entries a lead keeps; a new day's pushes out the oldest
  swing: Object.freeze({
    indexes: ["SPY", "QQQ"], maxStocks: 4, // the fifth place is kept for an index, and can stay empty (swingPlace)
    symbols: ["SPY", "QQQ", ...SWING_SYMBOLS], // one trade at a time on each
    daysOut: [28, 45],    // calendar days to expiry, so time decay stays slow while it's held
    holdDays: 14,         // calendar days; sold at the first check after that
    minStopPct: 0.75, maxStopPct: 8,
    until: 14 * 60,       // minutes after midnight ET: the desk meets after the leads' own trades, before this
    minViews: 3,          // fewer leads than this answering is not a desk view
  }),
});

export const emptyState = (now = Date.now()) => ({ telling: true, version: 1, startedAt: now, checkedAt: null, paused: false, spy: null, days: {}, trades: [], notes: [] });

export const isOpen = (t) => ["submitting", "open", "closing"].includes(t.status);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

const closedOf = (state, bot) => state.trades.filter((t) => t.status === "closed" && (!bot || t.bot === bot));
/** What a closed trade made for this record: one carried over from before a restart counts only from then. */
const earned = (t) => round(t.pnl - (t.before || 0));
export const equityOf = (state, bot) => RULES.bankroll + closedOf(state, bot).reduce((s, t) => s + earned(t), 0);
/** The day a trade closed. Market hours fall on the same date in New York and UTC. */
export const closeDay = (t) => (t.exitAt || t.day).slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const pnlOn = (state, day, bot) => closedOf(state, bot).filter((t) => closeDay(t) === day).reduce((s, t) => s + t.pnl, 0);

/** Why this bot may not open a trade now, or null when it may. */
export function blocked(state, bot, day) {
  if (state.paused) return "paused";
  const today = state.trades.filter((t) => t.bot === bot && t.day === day && t.status !== "void");
  const { maxOpen = 1 } = BOTS[bot];
  if (state.trades.filter((t) => t.bot === bot && isOpen(t)).length >= maxOpen) return maxOpen > 1 ? `already in ${maxOpen} trades` : "already in a trade";
  if (today.length >= BOTS[bot].maxPerDay) return "done for the day";
  if (pnlOn(state, day, bot) <= -RULES.bankroll * RULES.dailyLossPct / 100) return "hit its daily loss limit";
  const all = Object.keys(BOTS).length * RULES.bankroll;
  if (pnlOn(state, day) <= -all * RULES.deskDailyLossPct / 100) return "the desk hit its daily loss limit";
  return null;
}

/** Why the swing trader has no place for this symbol, or null. `held` is the symbols it's in now. */
export function swingPlace(held, symbol) {
  if (held.includes(symbol)) return `already in a ${symbol} trade`;
  const { indexes, maxStocks } = RULES.swing;
  const index = held.find((s) => indexes.includes(s));
  if (indexes.includes(symbol)) return index ? `the index place is taken by ${index}` : null;
  return held.filter((s) => !indexes.includes(s)).length >= maxStocks ? `already in ${maxStocks} stocks, and the last place is for an index` : null;
}

/** Why a swing trade can't be opened because of its company's next report, or null. `next` is the next session's date. */
export function earningsProblem(date, next) {
  if (!date) return "its next earnings date isn't known";
  return date <= next ? `it reports earnings on ${new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" })}` : null;
}

/** Check a plan { side, symbol, stop, target } against its symbol's live price. Null when it's sound. */
export function planProblem(plan, price, { minStopPct, maxStopPct, symbols } = RULES) {
  const long = plan.side === "long";
  if (!long && plan.side !== "short") return "no direction given";
  if (!symbols.includes(plan.symbol)) return "not a symbol the desk trades";
  if (!price) return "no live price";
  const dir = long ? 1 : -1;
  const risk = (price.last - Number(plan.stop)) * dir, reward = (Number(plan.target) - price.last) * dir;
  if (!(risk > 0)) return "the stop is on the wrong side of the price";
  if (!(reward > 0)) return "the target is on the wrong side of the price";
  const stopPct = (risk / price.last) * 100;
  if (stopPct < minStopPct) return `the stop is too tight (${round(stopPct)}%)`;
  if (stopPct > maxStopPct) return `the stop is too wide (${round(stopPct)}%)`;
  if (reward / risk < RULES.minReward * 0.95) return `the reward is smaller than the risk (${round(reward / risk)} to 1)`;
  if (reward / risk > RULES.maxReward) return `the target is unrealistic for the stop (${round(reward / risk)} to 1)`;
  return null;
}

/**
 * The contract and size for a sound plan: the nearest expiry, the strike closest to the price that the risk can
 * pay for (on a high-priced stock that can be a little out of the money), and as
 * many contracts as the risk allows. `taken` contracts are skipped, because the broker refuses to buy
 * one while another bot's sell order is resting on it. Size comes only from here.
 */
export function pickContract(chain, price, equity, taken = []) {
  const open = chain.filter((c) => !taken.includes(c.contract) && ((c.ask - c.bid) / c.last) * 100 <= RULES.maxSpreadPct);
  if (!open.length) return { refused: "no contract with a fair price" };
  const expiry = open.map((c) => c.expiry).sort()[0];
  const near = open.filter((c) => c.expiry === expiry).sort((a, b) => Math.abs(a.strike - price.last) - Math.abs(b.strike - price.last));
  const budget = (equity * RULES.riskPct) / 100, lossOn = (c) => c.ask * (1 - RULES.floor) * 100;
  const pick = near.find((c) => lossOn(c) <= budget) || near[0];
  const lossEach = lossOn(pick);
  const qty = Math.floor(budget / lossEach);
  if (qty < 1) return { refused: `one contract costs too much to risk ($${Math.round(pick.ask * 100)})` };
  return { contract: pick.contract, strike: pick.strike, expiry, qty, entry: pick.ask, risk: round(lossEach * qty), floor: round(pick.ask * RULES.floor) };
}

/** Why an open trade should come off now, or null. The plan's levels are checked at each run. */
export function exitReason(trade, price, quote) {
  const dir = trade.side === "long" ? 1 : -1;
  if (price && (price.last - trade.target) * dir >= 0) return "target";
  if (price && (price.last - trade.stop) * dir <= 0) return "stop";
  // The broker isn't holding a stop. A swing trade is also checked at the open, when a wide quote means little.
  const fair = !trade.swing || (quote && (quote.ask - quote.bid) / quote.last <= 0.2);
  if (!trade.resting && fair && quote && quote.bid <= trade.floor) return "stop";
  return null;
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

/** Update a trade from its broker orders: the entry, the resting stop, closing orders, and earlier days' stops. */
export function applyOrders(trade, entry, stop = null, closes = [], oldStops = []) {
  const filled = Number(entry.filled_qty) || 0;
  if (!filled) {
    if (orderDone(entry)) { trade.status = "void"; trade.note = `the entry was ${entry.status}`; }
    return trade;
  }
  if (!orderDone(entry)) return trade; // still filling
  trade.qty = filled;
  trade.entry = Number(entry.filled_avg_price);
  trade.entryAt = entry.filled_at || trade.entryAt || null;
  if (entry.type) trade.entryType = entry.type;
  if (trade.status === "submitting") trade.status = "open";
  trade.resting = Boolean(stop) && !orderDone(stop);
  const exits = [stop, ...oldStops, ...closes].filter(Boolean).filter((o) => Number(o.filled_qty) > 0);
  const out = exits.reduce((s, o) => s + Number(o.filled_qty), 0);
  trade.left = Math.max(0, filled - out);
  if (out >= filled) {
    const exit = exits.reduce((s, o) => s + Number(o.filled_qty) * Number(o.filled_avg_price), 0) / out;
    const last = exits.sort((x, y) => Date.parse(x.filled_at || 0) - Date.parse(y.filled_at || 0)).pop();
    const pnl = (exit - trade.entry) * filled * 100;
    Object.assign(trade, {
      status: "closed", exit: round(exit), exitAt: last.filled_at || null,
      how: closes.includes(last) ? trade.why || "time" : "floor",
      pnl: round(pnl), r: trade.risk ? round(pnl / trade.risk) : null,
    });
    trade.entry = round(trade.entry);
    if (last.type) trade.exitType = last.type;
  }
  return trade;
}

/** The broker's order types for a trade. Trades closed before these were kept used market orders, or the resting stop. */
export const orderTypes = (t) => ({
  entryType: t.entryType || "market",
  exitType: t.status === "closed" ? t.exitType || (t.how === "floor" ? "stop" : "market") : null,
});

/** Add a lead's entry for the day. Only the last few days are kept. An empty entry changes nothing. */
export function writeNotebook(state, bot, day, text) {
  const clean = typeof text === "string" ? text.trim().slice(0, RULES.notebookLength) : "";
  if (!clean || !["lead", "desk"].includes(BOTS[bot]?.kind)) return;
  state.notebooks ||= {};
  state.notebooks[bot] = [...(state.notebooks[bot] || []).filter((n) => n.day !== day), { day, text: clean }].slice(-RULES.notebookDays);
}
/** A lead's kept entries, oldest first. */
export const readNotebook = (state, bot) => state.notebooks?.[bot] || [];

const tally = (list) => {
  const rs = list.map((t) => t.r).filter(Number.isFinite);
  return { trades: list.length, won: list.filter((t) => t.pnl > 0).length, averageR: rs.length ? round(rs.reduce((a, b) => a + b, 0) / rs.length) : null };
};
const ENDED = { target: "reached the target", stop: "hit the plan's stop", floor: "the option lost half its value", time: "sold at the end of the day", desk: "the desk closed it", held: "reached the longest it may be held", earnings: "sold before its earnings report" };

/**
 * What a lead is shown of its own past before it decides, or null when there's nothing yet. Only its own
 * trades from earlier days: never another bot's, and never the standings.
 */
export function ownRecord(state, bot, day) {
  const closed = closedOf(state, bot).filter((t) => t.day < day);
  const refused = Object.entries(state.days).filter(([d, all]) => d < day && all[bot]?.refused).sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(-5).map(([d, all]) => ({ day: d, action: all[bot].action, why: all[bot].refused }));
  if (!closed.length && !refused.length) return null;
  const groups = {};
  for (const t of closed) (groups[`${t.symbol} ${t.side}`] ||= []).push(t);
  return {
    overall: tally(closed),
    byDirection: Object.fromEntries(Object.entries(groups).map(([k, list]) => [k, tally(list)])),
    endedBy: closed.reduce((n, t) => { const k = ENDED[t.how] || "closed"; return { ...n, [k]: (n[k] || 0) + 1 }; }, {}),
    recentTrades: closed.slice(-RULES.remembered).map((t) => ({
      day: t.day, symbol: t.symbol, side: t.side, priceAtEntry: t.spot ?? null, stop: t.stop, target: t.target, priceAtExit: t.exitSpot ?? null,
      ended: ENDED[t.how] || "closed", profit: t.pnl, r: t.r, ...(t.reason ? { yourReason: t.reason } : {}),
    })),
    notTaken: refused,
  };
}

/** An open trade's profit so far, or null when there's no price for its contract. */
export function openProfit(t, prices = {}) {
  const last = ["open", "closing"].includes(t.status) ? prices[t.contract]?.last : null;
  return last > 0 && t.entry > 0 ? round((last - t.entry) * t.qty * 100) : null;
}

const isHeld = (t) => ["open", "closing"].includes(t.status);
/** An open trade's profit so far, at the last price we knew when there's no price now. */
const heldProfit = (t, prices) => openProfit(t, prices) ?? openProfit(t, { [t.contract]: { last: t.mark } });

/**
 * A new record that starts now. An open swing trade carries over, and `before` is what it had already made, so
 * everything starts from zero. `spy` is SPY's price now, which the comparison with holding it is measured from.
 */
export function startOver(state, prices, spy, day, now = Date.now()) {
  const trades = state.trades.filter(isOpen).map(({ dayEnd, ...t }) => ({ ...t, since: day, before: heldProfit(t, prices) ?? 0 }));
  return { ...emptyState(now), trades, spy: spy > 0 ? { start: spy, last: spy } : null };
}

/** What the one account behind all the bots started with. */
export const ACCOUNT_START = 1_000_000;

/** The trades the P&L calendar counts: a retired bot's are left out, so the balance and the calendar always agree. */
const shownTrades = (state) => ({ ...state, trades: state.trades.filter((t) => BOTS[t.bot]) });

/** Every closed trade plus what's open at its latest known price. */
function bookValue(all, prices = {}) {
  const state = shownTrades(all);
  const openPnl = state.trades.filter(isHeld).reduce((s, t) => s + (heldProfit(t, prices) ?? t.before ?? 0) - (t.before || 0), 0);
  return round(ACCOUNT_START + closedOf(state).reduce((s, t) => s + earned(t), 0) + openPnl);
}

/** The last session as its closed trades tell it, for a record that has no balance written down yet. */
function sessionFromTrades(all) {
  const state = shownTrades(all);
  const closed = closedOf(state).filter((t) => t.exitAt).sort((a, b) => (a.exitAt < b.exitAt ? -1 : 1));
  if (!closed.length) return null;
  const day = closeDay(closed.at(-1));
  let v = ACCOUNT_START + closedOf(state).filter((t) => closeDay(t) < day).reduce((s, t) => s + earned(t), 0);
  const base = round(v);
  return { day, base, line: closed.filter((t) => closeDay(t) === day).map((t) => { v += earned(t); return [Date.parse(t.exitAt), round(v)]; }) };
}

/**
 * Write down the balance at a check: { day, base, line: [[time, value], …], past }. A new session starts from the
 * last one's closing balance, and the sessions before it are kept in `past`, one value a half hour. Checks after the close still count for that day; other closed days add nothing.
 */
export function recordBalance(state, prices, day, now, marketOpen) {
  const held = state.trades.filter(isHeld);
  // Each open trade's profit at the end of the session, so the calendar can tell one day's move from the next.
  const endDay = (again) => {
    const on = state.balance?.day;
    for (const t of held) {
      const profit = heldProfit(t, {});
      if (on >= t.day && profit != null && (again || t.dayEnd?.[on] == null)) t.dayEnd = { ...t.dayEnd, [on]: profit };
    }
  };
  endDay(false);
  for (const t of held) if (prices[t.contract]?.last > 0) t.mark = prices[t.contract].last;
  const value = bookValue(state, prices);
  if (!state.balance) {
    state.balance = sessionFromTrades(state);
    if (state.balance) state.balance.line.push([now, value]);
  }
  if (marketOpen && state.balance?.day !== day) {
    const { base = ACCOUNT_START, line = [], past = [] } = state.balance || {};
    const halfHours = [...new Map(line.map((p) => [Math.floor(p[0] / 1_800_000), p])).values()];
    state.balance = { day, base: line.at(-1)?.[1] ?? base, line: [], past: [...past, ...halfHours] };
  }
  if (state.balance?.day === day) state.balance.line.push([now, value]);
  endDay(state.balance?.day === day);
  return value;
}

/** What a trade made on each trading day it was on: [{ day, pnl, closed }]. So a past day never changes. */
function tradeDays(t, session, prices) {
  const closed = t.status === "closed";
  if (!closed && !isHeld(t)) return [];
  const last = closed ? closeDay(t) : [session, t.since || t.day].sort().at(-1);
  const marks = Object.entries(t.dayEnd || {}).filter(([d]) => d < last).sort(([a], [b]) => (a < b ? -1 : 1));
  const now = closed ? t.pnl : heldProfit(t, prices);
  // With no price at all, the last day hasn't moved from the one before.
  const steps = [...marks, [last, now ?? marks.at(-1)?.[1] ?? t.before ?? 0]];
  return steps.map(([day, profit], i) => ({ day, pnl: round(profit - (steps[i - 1]?.[1] ?? t.before ?? 0)), closed: closed && i === steps.length - 1 }));
}
const lastSession = (state) => (state.balance || sessionFromTrades(state))?.day || "";

/**
 * What each bot made on each trading day: { day: { bot: { pnl, closed, open } } }, with how many trades it closed
 * that day and how many it was still holding at the end of it. Retired bots are left out.
 */
export function profitDays(state, prices = {}) {
  const days = {}, session = lastSession(state);
  for (const t of shownTrades(state).trades) {
    for (const d of tradeDays(t, session, prices)) {
      const sum = (days[d.day] ||= {})[t.bot] ||= { pnl: 0, closed: 0, open: 0 };
      sum.pnl = round(sum.pnl + d.pnl);
      sum[d.closed ? "closed" : "open"] += 1;
    }
  }
  return days;
}

/** One day's trades, each with what it made that day and whether it was still on when the day ended. */
export function tradesOn(state, day, prices = {}) {
  const session = lastSession(state);
  return shownTrades(state).trades.flatMap((t) => tradeDays(t, session, prices).filter((d) => d.day === day)
    .map((d) => ({ ...t, dayPnl: d.pnl, held: !d.closed, openPnl: openProfit(t, prices) })));
}

/** SPY's half-hour bars since the test began, thinned evenly. Both small lines take their points at these times. */
const LINE_POINTS = 40;
function lineBars(state, bars) {
  const since = bars.filter((b) => b.t * 1000 >= state.startedAt);
  return Array.from({ length: Math.min(LINE_POINTS, since.length) }, (_, i) => since[Math.floor(i * Math.max(1, since.length / LINE_POINTS))]);
}

/**
 * The balance now, how far it is from the close before the latest session, and the line since the test began.
 * The line has a point for each of SPY's bars, so it covers the same time as `spyLine`; without them it uses every check.
 */
export function balanceNow(state, prices, bars = []) {
  const value = bookValue(state, prices);
  const { day, base, line, past = [] } = state.balance || sessionFromTrades(state) || { day: null, base: ACCOUNT_START, line: [] };
  const checks = [...past, ...line];
  const ends = lineBars(state, bars).map((b) => (b.t + 1800) * 1000);
  const points = ends.length ? ends.map((end) => checks.findLast(([t]) => t <= end)?.[1] ?? ACCOUNT_START) : checks.map(([, v]) => v);
  return { value, change: round(value - base), changePct: round((value / base - 1) * 100), day, line: [ACCOUNT_START, ...points, value] };
}

/** Holding SPY since the test began, as prices for a small line. It starts and ends on the prices `standings` measures between. */
export function spyLine(state, bars, prices = {}) {
  const closes = lineBars(state, bars).map((b) => b.c);
  if (!state.spy || !bars.length) return null; // no bars at all means they couldn't be read
  return [state.spy.start, ...closes, prices.SPY?.last || state.spy.last];
}

/** The scoreboard. `prices` holds SPY and the open contracts, to value open trades. */
/** A bot's bias with nothing open: its latest decision (long, short or pass), or its last trade's side if that doesn't say. */
function lastBias(state, bot, closed) {
  const day = Object.keys(state.days).sort().reverse().find((d) => state.days[d][bot]?.action);
  const last = day && state.days[day][bot].action;
  return ["long", "short", "pass"].includes(last) ? last : closed.at(-1)?.side || null;
}

export function standings(state, prices = {}) {
  const spy = state.spy && prices.SPY?.last ? round((prices.SPY.last / state.spy.start - 1) * 100) : state.spy ? round((state.spy.last / state.spy.start - 1) * 100) : null;
  const rows = Object.entries(BOTS).map(([id, bot]) => {
    const closed = closedOf(state, id);
    const open = state.trades.filter((t) => t.bot === id && isHeld(t));
    // Each open trade on its own, so the card can show them one by one. No price means no figure, never $0.
    const positions = open.map((t) => { const now = openProfit(t, prices), pnl = now == null ? null : round(now - (t.before || 0)); return { symbol: t.symbol, side: t.side, pnl, returnPct: pnl == null ? null : round((pnl / RULES.bankroll) * 100) }; });
    const openPnl = round(positions.reduce((s, p) => s + (p.pnl || 0), 0));
    let equity = RULES.bankroll, peak = equity, drawdown = 0;
    for (const t of closed) { equity += earned(t); peak = Math.max(peak, equity); drawdown = Math.max(drawdown, (peak - equity) / peak); }
    const wins = closed.filter((t) => t.pnl > 0).length;
    const rs = closed.map((t) => t.r).filter(Number.isFinite);
    return {
      id, name: bot.name, kind: bot.kind, trades: closed.length + open.length, closed: closed.length, open: open.length,
      positions, lastBias: lastBias(state, id, closed),
      pnl: round(equity - RULES.bankroll + openPnl), openPnl,
      returnPct: round(((equity + openPnl) / RULES.bankroll - 1) * 100),
      winRate: closed.length ? Math.round((wins / closed.length) * 100) : null,
      avgR: rs.length ? round(rs.reduce((a, b) => a + b, 0) / rs.length) : null,
      drawdownPct: round(drawdown * 100),
    };
  });
  return { spyPct: spy, rows: rows.sort((a, b) => b.pnl - a.pnl) };
}

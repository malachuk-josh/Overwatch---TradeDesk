import { describe, expect, it } from "vitest";
import { BOTS, RULES, applyOrders, blocked, emptyState, hourBars, routeTrade, sizeTrade, standings } from "../api/_paperLogic.js";

const price = { bid: 99.99, ask: 100.01, last: 100 };
const long = { side: "long", symbol: "SPY", stop: 99, target: 102 };
const etOf = (t) => { const d = new Date(t * 1000); return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() }; };

describe("the risk check", () => {
  it("sizes by risk and never by more than the bot has", () => {
    const wide = sizeTrade(long, price, 25_000);
    expect(wide).toMatchObject({ qty: 123, entry: 100.01 }); // $125 at risk over $1.01
    const tight = sizeTrade({ ...long, stop: 99.7, target: 101 }, price, 25_000);
    expect(tight.qty).toBe(249); // capped at $25,000 of stock
    expect(tight.risk).toBeLessThan(125);
  });

  it.each([
    [{ ...long, stop: 101 }, /wrong side/],
    [{ ...long, target: 99.5 }, /wrong side/],
    [{ ...long, stop: 99.95 }, /too tight/],
    [{ ...long, stop: 90, target: 130 }, /too wide/],
    [{ ...long, target: 100.5 }, /smaller than the risk/],
    [{ ...long, target: 110 }, /unrealistic/],
    [{ ...long, symbol: "GME" }, /not a symbol/],
    [{ ...long, stop: null }, /too wide/],
    [{ ...long, stop: undefined }, /wrong side/],
    [{ ...long, side: "pass" }, /no direction/],
  ])("refuses a bad proposal (%#)", (proposal, reason) => {
    expect(sizeTrade(proposal, price, 25_000).refused).toMatch(reason);
  });

  it("mirrors for shorts and needs a live price", () => {
    expect(sizeTrade({ side: "short", symbol: "QQQ", stop: 101, target: 98 }, price, 25_000)).toMatchObject({ entry: 99.99 });
    expect(sizeTrade(long, undefined, 25_000).refused).toMatch(/no live price/);
  });
});

describe("limits", () => {
  const closed = (bot, pnl, day = "2027-01-04") => ({ bot, day, status: "closed", pnl });
  it("stops a bot for the day at its trade count and loss limit", () => {
    const state = emptyState(1);
    expect(blocked(state, "jack", "2027-01-04")).toBeNull();
    state.trades.push(closed("jack", 50));
    expect(blocked(state, "jack", "2027-01-04")).toMatch(/done/);
    expect(blocked(state, "jack", "2027-01-05")).toBeNull();
    state.trades.push(closed("scalper", -RULES.bankroll * 0.016));
    expect(blocked(state, "scalper", "2027-01-04")).toMatch(/daily loss/);
  });
  it("stops everyone at the desk limit, and when paused", () => {
    const state = emptyState(1);
    state.trades.push(...["jack", "jesse", "mike"].map((b) => closed(b, -RULES.bankroll * 0.012)));
    expect(blocked(state, "ptj", "2027-01-04")).toMatch(/desk hit/);
    expect(blocked({ ...emptyState(1), paused: true }, "ptj", "x")).toBe("paused");
  });
  it("keeps opposite sides apart", () => {
    const state = emptyState(1);
    state.trades.push({ bot: "jack", status: "open", account: "a", symbol: "SPY", side: "long" });
    expect(routeTrade(state, { side: "short", symbol: "SPY" }, { a: true, b: false }).refused).toMatch(/Jack holds the other side/);
    expect(routeTrade(state, { side: "short", symbol: "QQQ" }, { a: true, b: false })).toEqual({ account: "a" });
    expect(routeTrade(state, { side: "short", symbol: "SPY" }, { a: true, b: true })).toEqual({ account: "b" });
  });
});

describe("results", () => {
  const entry = (over = {}) => ({ status: "filled", filled_qty: "10", filled_avg_price: "100", filled_at: "2027-01-04T15:00:00Z", legs: [{ id: "tp", type: "limit", status: "new", filled_qty: "0" }, { id: "sl", type: "stop", status: "held", filled_qty: "0" }], ...over });
  const trade = () => ({ side: "long", status: "submitting", risk: 10, qty: 10 });

  it("opens on a full fill and voids an entry that never filled", () => {
    expect(applyOrders(trade(), entry())).toMatchObject({ status: "open", left: 10 });
    expect(applyOrders(trade(), entry({ status: "partially_filled", filled_qty: "4" })).status).toBe("submitting");
    expect(applyOrders(trade(), entry({ status: "rejected", filled_qty: "0" })).status).toBe("void");
  });
  it("adds up exits split between the stop and a desk close", () => {
    const t = applyOrders(trade(), entry({ legs: [{ type: "stop", status: "canceled", filled_qty: "4", filled_avg_price: "99", filled_at: "2027-01-04T19:00:00Z" }] }), [{ status: "filled", type: "market", filled_qty: "6", filled_avg_price: "101", filled_at: "2027-01-04T19:01:00Z" }]);
    expect(t).toMatchObject({ status: "closed", exit: 100.2, pnl: 2, r: 0.2, how: "time" });
  });
  it("scores a short the right way round", () => {
    const t = applyOrders({ ...trade(), side: "short" }, entry({ legs: [{ type: "limit", status: "filled", filled_qty: "10", filled_avg_price: "98", filled_at: "2027-01-04T19:00:00Z" }] }));
    expect(t).toMatchObject({ pnl: 20, r: 2, how: "target" });
  });
  it("ranks bots, marks open trades and measures drawdown", () => {
    const state = emptyState(1);
    state.spy = { start: 100, last: 101 };
    const c = (bot, pnl, r) => ({ bot, day: "d", status: "closed", pnl, r });
    state.trades.push(c("jack", 100, 1), c("jack", -1001, -1), c("mike", 50, 0.5), { bot: "ptj", status: "open", symbol: "SPY", side: "short", entry: 101, qty: 10 });
    const { spyPct, rows } = standings(state, { SPY: price });
    expect(spyPct).toBe(0);
    expect(rows).toHaveLength(Object.keys(BOTS).length);
    expect(rows[0].id).toBe("mike");
    expect(rows.find((r) => r.id === "ptj")).toMatchObject({ openPnl: 10, trades: 0, winRate: null });
    expect(rows.find((r) => r.id === "jack")).toMatchObject({ pnl: -901, winRate: 50, avgR: 0, early: true, drawdownPct: 1 });
    expect(RULES.enoughTrades).toBeGreaterThanOrEqual(50);
  });
});

describe("scalper bars", () => {
  const T0 = Date.UTC(2027, 0, 4, 9, 30) / 1000;
  const half = (n) => Array.from({ length: n }, (_, i) => ({ t: T0 + i * 1800, o: i, h: i + 1, l: i - 1, c: i + 0.5 }));
  it("joins half hours from 9:30 and leaves out an hour still forming", () => {
    const bars = hourBars(half(5), etOf, T0 + 5 * 1800);
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ t: T0, o: 0, h: 2, l: -1, c: 1.5 });
  });
  it("keeps the lone last half hour of the day", () => {
    expect(hourBars(half(13), etOf, T0 + 13 * 1800)).toHaveLength(7);
  });
});

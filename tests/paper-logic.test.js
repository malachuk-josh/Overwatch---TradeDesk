import { describe, expect, it } from "vitest";
import { balanceNow, recordBalance, spyLine, BOTS, RULES, applyOrders, blocked, emptyState, exitReason, hourBars, orderTypes, pickContract, planProblem, profitDays, standings } from "../api/_paperLogic.js";

const price = { bid: 99.99, ask: 100.01, last: 100 };
const long = { side: "long", symbol: "SPY", stop: 99, target: 102 };
const etOf = (t) => { const d = new Date(t * 1000); return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() }; };

describe("the plan check", () => {
  it("accepts a sound plan either way", () => {
    expect(planProblem(long, price)).toBeNull();
    expect(planProblem({ side: "short", symbol: "QQQ", stop: 101, target: 98 }, price)).toBeNull();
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
  ])("refuses a bad plan (%#)", (plan, reason) => {
    expect(planProblem(plan, price)).toMatch(reason);
  });
  it("needs a live price", () => { expect(planProblem(long, undefined)).toMatch(/no live price/); });
});

describe("choosing the contract", () => {
  const c = (contract, strike, expiry, ask, bid = ask - 0.04) => ({ contract, strike, expiry, bid, ask, last: (bid + ask) / 2 });
  const chain = [c("late", 100, "2027-01-08", 3), c("near", 100, "2027-01-06", 2), c("next", 101, "2027-01-06", 1.5), c("wide", 99.9, "2027-01-06", 2, 1)];
  it("takes the nearest expiry and strike, and sizes so half the premium is the risk", () => {
    expect(pickContract(chain, price, 25_000)).toEqual({ contract: "near", strike: 100, expiry: "2027-01-06", qty: 5, entry: 2, risk: 500, floor: 1 });
  });
  it("leaves alone a contract another bot holds", () => {
    expect(pickContract(chain, price, 25_000, ["near"]).contract).toBe("next");
  });
  it("refuses when nothing is fairly priced or affordable", () => {
    expect(pickContract([chain[3]], price, 25_000).refused).toMatch(/fair price/);
    expect(pickContract([], price, 25_000).refused).toMatch(/fair price/);
    expect(pickContract([c("dear", 100, "2027-01-06", 11)], price, 25_000).refused).toMatch(/costs too much/);
  });
  it("can never spend more than the bot has", () => {
    for (const ask of [0.05, 0.5, 2, 9.9]) {
      const pick = pickContract([c("x", 100, "2027-01-06", ask, ask)], price, 25_000);
      expect(pick.qty * ask * 100).toBeLessThanOrEqual(25_000 * 0.0401);
    }
  });
});

describe("when to get out", () => {
  const call = { side: "long", stop: 99, target: 102, floor: 1, resting: true };
  const put = { side: "short", stop: 101, target: 98, floor: 1, resting: true };
  it("follows SPY or QQQ, not the option", () => {
    expect(exitReason(call, { last: 100 })).toBeNull();
    expect(exitReason(call, { last: 102 })).toBe("target");
    expect(exitReason(call, { last: 98.9 })).toBe("stop");
    expect(exitReason(put, { last: 98 })).toBe("target");
    expect(exitReason(put, { last: 101.2 })).toBe("stop");
  });
  it("watches the premium only when no stop is resting at the broker", () => {
    expect(exitReason(call, { last: 100 }, { bid: 0.9 })).toBeNull();
    expect(exitReason({ ...call, resting: false }, { last: 100 }, { bid: 0.9 })).toBe("stop");
    expect(exitReason(call, undefined, undefined)).toBeNull();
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
    state.trades.push(closed("scalper", -RULES.bankroll * 0.051));
    expect(blocked(state, "scalper", "2027-01-04")).toMatch(/daily loss/);
  });
  it("stops everyone at the desk limit, and when paused", () => {
    const state = emptyState(1);
    state.trades.push(...["jack", "jesse", "mike"].map((b) => closed(b, -RULES.bankroll * 0.048)));
    expect(blocked(state, "ptj", "2027-01-04")).toMatch(/desk hit/);
    expect(blocked({ ...emptyState(1), paused: true }, "ptj", "x")).toBe("paused");
  });
});

describe("results", () => {
  const entry = (over = {}) => ({ status: "filled", filled_qty: "5", filled_avg_price: "2", filled_at: "2027-01-04T15:00:00Z", ...over });
  const sell = (over = {}) => ({ status: "filled", filled_qty: "5", filled_avg_price: "3", filled_at: "2027-01-04T19:00:00Z", ...over });
  const trade = (over = {}) => ({ side: "long", status: "submitting", risk: 500, qty: 5, ...over });

  it("opens on a full fill and voids an entry that never filled", () => {
    expect(applyOrders(trade(), entry())).toMatchObject({ status: "open", left: 5, resting: false });
    expect(applyOrders(trade(), entry(), { status: "new", filled_qty: "0" })).toMatchObject({ status: "open", resting: true });
    expect(applyOrders(trade(), entry({ status: "partially_filled", filled_qty: "2" })).status).toBe("submitting");
    expect(applyOrders(trade(), entry({ status: "rejected", filled_qty: "0" })).status).toBe("void");
  });
  it("counts 100 shares a contract", () => {
    expect(applyOrders(trade({ why: "target" }), entry(), null, [sell()])).toMatchObject({ status: "closed", exit: 3, pnl: 500, r: 1, how: "target" });
  });
  it("profits on a put when the put gains", () => {
    expect(applyOrders(trade({ side: "short", why: "target" }), entry(), null, [sell()]).pnl).toBe(500);
  });
  it("adds up exits split between the resting stop and a desk sale", () => {
    const t = applyOrders(trade({ why: "time" }), entry(), { status: "canceled", filled_qty: "2", filled_avg_price: "1", filled_at: "2027-01-04T18:00:00Z" }, [sell({ filled_qty: "3" })]);
    expect(t).toMatchObject({ status: "closed", exit: 2.2, pnl: 100, how: "time" });
  });
  it("names the resting stop when that's what closed it", () => {
    expect(applyOrders(trade(), entry(), sell({ filled_avg_price: "1" }))).toMatchObject({ pnl: -500, r: -1, how: "floor" });
  });
  it("keeps the broker's order types, and knows what older trades used", () => {
    const limit = applyOrders(trade({ why: "target" }), entry({ type: "limit" }), null, [sell({ type: "market" })]);
    expect(orderTypes(limit)).toEqual({ entryType: "limit", exitType: "market" });
    expect(orderTypes(applyOrders(trade(), entry({ type: "market" }), sell({ type: "stop" })))).toEqual({ entryType: "market", exitType: "stop" });
    expect(orderTypes({ status: "closed", how: "target" })).toEqual({ entryType: "market", exitType: "market" });
    expect(orderTypes({ status: "closed", how: "floor" })).toEqual({ entryType: "market", exitType: "stop" });
    expect(orderTypes({ status: "open" })).toEqual({ entryType: "market", exitType: null });
  });
  it("draws holding SPY between the prices its return is measured from", () => {
    const state = { ...emptyState(1_000_000), spy: { start: 100, last: 99 } };
    const bars = Array.from({ length: 200 }, (_, i) => ({ t: 900 + i * 10, c: i }));
    const line = spyLine(state, bars, {});
    expect([line[0], line[1], line.at(-1), line.length]).toEqual([100, 10, 99, 42]); // the bars before the start are left out
    expect(spyLine(state, bars, { SPY: { last: 101 } }).at(-1)).toBe(101);
    expect(spyLine(state, bars.slice(0, 12), {})).toEqual([100, 10, 11, 99]);
    expect(spyLine(state, bars.slice(0, 5), {})).toEqual([100, 99]); // just started: no bar of its own yet
    expect(spyLine(state, [], {})).toBeNull();
    expect(spyLine({ ...state, spy: null }, bars, {})).toBeNull();
  });
  it("ranks bots, marks open trades and measures drawdown", () => {
    const state = emptyState(1);
    state.spy = { start: 100, last: 101 };
    const c = (bot, pnl, r, side) => ({ bot, day: "d", status: "closed", pnl, r, side });
    state.trades.push(c("jack", 100, 1, "long"), c("jack", -1001, -1, "short"), c("mike", 50, 0.5, "long"), { bot: "ptj", status: "open", contract: "C1", side: "short", entry: 2, qty: 3 });
    const { spyPct, rows } = standings(state, { SPY: price, C1: { last: 2.1 } });
    expect(spyPct).toBe(0);
    expect(rows).toHaveLength(Object.keys(BOTS).length);
    expect(rows[0].id).toBe("mike");
    expect(rows.find((r) => r.id === "ptj")).toMatchObject({ openPnl: 30, trades: 1, closed: 0, open: 1, winRate: null });
    expect(rows.find((r) => r.id === "jack")).toMatchObject({ pnl: -901, winRate: 50, avgR: 0, trades: 2, open: 0, drawdownPct: 1, lastBias: "short" }); // no decision on record, so its last trade's
    const bias = (id) => standings(state, {}).rows.find((r) => r.id === id).lastBias;
    expect(bias("jesse")).toBeNull();
    state.days = { "2027-01-04": { jack: { action: "long" }, mike: { action: "pass" }, jesse: { action: "pass" } }, "2027-01-05": { jack: { action: "pass" }, mike: { action: "short", refused: "x" }, jesse: { tries: 1 } } };
    expect([bias("jack"), bias("mike"), bias("jesse")]).toEqual(["pass", "short", "pass"]);
    state.days["2027-01-05"].mike = { action: "hold" };
    expect(bias("mike")).toBe("long"); // holding isn't a direction, so it's the last trade's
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

describe("the account's balance", () => {
  // The first real day, with a retired bot's loss that doesn't count and one swing trade held overnight.
  const book = () => ({ ...emptyState(0), trades: [
    ...[["coin", -1661], ["mike", 2160], ["ptj", 4040], ["jack", 3648], ["scalper", 1177]].map(([bot, pnl], i) => ({ bot, pnl, status: "closed", day: "2026-12-31", exitAt: `2026-12-31T1${5 + i}:00:00Z` })),
    { bot: "swing", status: "open", day: "2026-12-31", contract: "Q", qty: 2, entry: 15.07 },
  ] });
  const at = (last) => ({ Q: { last } });

  it("adds up every trade before anything was written down", () => {
    expect(balanceNow(book(), at(13.31))).toEqual({ value: 1010673, change: 10673, changePct: 1.07, day: "2026-12-31", line: [1000000, 1002160, 1006200, 1009848, 1011025, 1010673] });
    // The P&L calendar's own sum for the day.
    expect(Object.values(profitDays(book(), at(13.31))["2026-12-31"]).reduce((s, d) => s + d.pnl, 0)).toBe(10673);
  });
  it("measures a new session from the last one's close, and leaves a holiday alone", () => {
    const state = book();
    recordBalance(state, at(13.31), "2027-01-01", 1, false); // New Year's Day: the last session is written down
    recordBalance(state, at(13.31), "2027-01-01", 2, false);
    expect(state.balance).toMatchObject({ day: "2026-12-31", base: 1000000 });
    expect(state.balance.line).toHaveLength(5);
    recordBalance(state, at(14.31), "2027-01-04", 3, true);
    expect(balanceNow(state, at(15.31))).toEqual({ value: 1011073, change: 400, changePct: 0.04, day: "2027-01-04", line: [1000000, 1002160, 1006200, 1009848, 1011025, 1010673, 1010873, 1011073] });
    recordBalance(state, at(15.31), "2027-01-04", 4, false); // after the close the same day
    expect(state.balance.line.at(-1)[1]).toBe(1011073);
    expect(balanceNow(state, {}).value).toBe(1011073); // no price at all: the last one known
  });
  it("draws the line since the test began, at the same times as SPY's", () => {
    const state = { ...book(), startedAt: Date.parse("2026-12-30T23:00:00Z"), spy: { start: 700, last: 690 } };
    recordBalance(state, at(13.31), "2027-01-01", Date.parse("2026-12-31T21:30:00Z"), false);
    recordBalance(state, at(14.31), "2027-01-04", Date.parse("2027-01-04T14:45:00Z"), true);
    recordBalance(state, at(15.31), "2027-01-04", Date.parse("2027-01-04T15:00:00Z"), true);
    const bar = (iso, c) => ({ t: Date.parse(iso) / 1000, c });
    const bars = [bar("2026-12-30T20:30:00Z", 1), bar("2026-12-31T14:30:00Z", 699), bar("2026-12-31T17:00:00Z", 698), bar("2026-12-31T20:30:00Z", 697), bar("2027-01-04T14:30:00Z", 696), bar("2027-01-04T15:00:00Z", 695)];
    const { line, change } = balanceNow(state, at(16.31), bars);
    expect(line).toEqual([1000000, 1000000, 1006200, 1011025, 1011073, 1011073, 1011273]);
    expect(change).toBe(600); // the number under it is still the session's own
    expect(spyLine(state, bars)).toHaveLength(line.length);
    // A third session keeps the first two, one value a half hour.
    recordBalance(state, at(16.31), "2027-01-05", Date.parse("2027-01-05T14:45:00Z"), true);
    expect(state.balance.past.map(([, v]) => v)).toEqual([1002160, 1006200, 1009848, 1011025, 1010673, 1010873, 1011073]);
    expect(balanceNow(state, at(16.31)).line.slice(0, 2)).toEqual([1000000, 1002160]);
  });
  it("starts at the opening balance", () => {
    expect(balanceNow(emptyState(0), {})).toEqual({ value: 1000000, change: 0, changePct: 0, day: null, line: [1000000, 1000000] });
  });
});

import { describe, expect, it } from "vitest";
import { emptyState, profitDays, recordBalance, tradesOn } from "../api/_paperLogic.js";
import { monthGrid, stepMonth } from "../src/pnlCalendar.jsx";

const closed = (bot, day, pnl, over = {}) => ({ bot, day, status: "closed", pnl, ...over });
const one = (pnl, n = 1, open = n ? 0 : 1) => ({ pnl, closed: n, open });

describe("the profit calendar", () => {
  it("counts closed trades on the day they closed, without retired bots", () => {
    const trades = [closed("jack", "2026-12-31", 1700), closed("scalper", "2026-12-31", -200), closed("scalper", "2026-12-31", 50), closed("coin", "2026-12-31", -900),
      closed("swing", "2026-12-28", 400, { exitAt: "2026-12-31T19:00:00Z" }), { bot: "mike", day: "2026-12-31", status: "open" }];
    expect(profitDays({ ...emptyState(1), trades })).toEqual({ "2026-12-31": { jack: one(1700), scalper: one(-150, 2), swing: one(400), mike: one(0, 0) } });
  });

  it("gives a trade held for days what it moved on each, and a holiday nothing", () => {
    const swing = { bot: "swing", day: "2026-12-31", status: "open", contract: "Q", qty: 2, entry: 15.07 };
    const state = { ...emptyState(1), trades: [closed("jack", "2026-12-31", 11025, { exitAt: "2026-12-31T19:00:00Z" }), swing] };
    const at = (last) => ({ Q: { last } });
    const thursday = { jack: one(11025), swing: one(-352, 0) };
    expect(profitDays(state, at(13.31))).toEqual({ "2026-12-31": thursday });
    // On the holiday, January's page still shows the whole week.
    expect(monthGrid(profitDays(state, at(13.31)), "2027-01").weeks[0]).toMatchObject({ pnl: 10673, trades: 1 });
    recordBalance(state, at(13.31), "2027-01-01", 1, false);
    expect(profitDays(state, at(13.31))).toEqual({ "2026-12-31": thursday });
    recordBalance(state, at(14), "2027-01-04", 2, true);
    expect(profitDays(state, at(14.31))).toEqual({ "2026-12-31": thursday, "2027-01-04": { swing: one(200, 0) } });
    recordBalance(state, at(14.31), "2027-01-04", 3, false);
    Object.assign(swing, { status: "closed", pnl: 86, exitAt: "2027-01-05T15:00:00Z" });
    expect(profitDays(state)).toEqual({ "2026-12-31": thursday, "2027-01-04": { swing: one(200, 0) }, "2027-01-05": { swing: one(238) } });
    // Picking a day shows that day's side of the trade.
    expect(tradesOn(state, "2026-12-31").map((t) => [t.bot, t.dayPnl, t.held])).toEqual([["jack", 11025, false], ["swing", -352, true]]);
    expect(tradesOn(state, "2027-01-05").map((t) => [t.bot, t.dayPnl, t.held])).toEqual([["swing", 238, false]]);
  });

  it("keeps the last session's mark when the first check since then is on a new day", () => {
    const swing = { bot: "swing", day: "2026-12-31", status: "open", contract: "Q", qty: 2, entry: 15.07, mark: 13.31 };
    const state = { ...emptyState(1), trades: [swing], balance: { day: "2026-12-31", base: 1_000_000, line: [[1, 999_648]] } };
    recordBalance(state, { Q: { last: 14.31 } }, "2027-01-04", 2, true);
    expect(swing.dayEnd).toEqual({ "2026-12-31": -352, "2027-01-04": -152 });
  });

  it("lays a month out in whole trading weeks, and counts only its own days in the month", () => {
    const days = { "2026-11-30": { jack: one(7) }, "2026-12-01": { jack: one(100) }, "2026-12-04": { jack: one(-40), mike: one(-10) }, "2026-12-31": { mike: one(500) }, "2027-01-01": { jack: one(9) } };
    const { weeks, total } = monthGrid(days, "2026-12");
    expect(weeks).toHaveLength(5);
    expect(weeks[0].days[0]).toMatchObject({ day: "2026-11-30", inMonth: false, pnl: 7 });
    expect(weeks[0]).toMatchObject({ pnl: 57, trades: 4 });
    expect(weeks[4]).toMatchObject({ pnl: 509, trades: 2 });
    expect(total).toEqual({ pnl: 550, trades: 4, green: 2, red: 1 });
    expect(monthGrid(days, "2026-12", "jack").total).toEqual({ pnl: 60, trades: 2, green: 1, red: 1 });
    expect(monthGrid({}, "2027-05").weeks[0].days[0].day).toBe("2027-05-03"); // starts on a Saturday
    expect(monthGrid({}, "2027-08").weeks[0].days[0].day).toBe("2027-08-02"); // starts on a Sunday
  });

  it("gives each day, week and month its percentage of the balance it opened with", () => {
    const days = { "2026-12-31": { jack: one(10673), coin: one(0) }, "2027-01-04": { jack: one(-5000), mike: one(-2000) }, "2027-01-05": { mike: one(3000) } };
    const { weeks, total } = monthGrid(days, "2027-01", "", 1_000_000);
    expect(weeks[0].days[3].pct).toBe(1.07); // as on the Forward test card
    expect(weeks[0].pct).toBe(1.07);
    expect(weeks[1].days.slice(0, 2).map((d) => d.pct)).toEqual([-0.69, 0.3]); // −7,000 of 1,010,673, then 3,000 of 1,003,673
    expect([weeks[1].pct, total.pct]).toEqual([-0.4, -0.4]);
    // One bot is measured against its own money.
    expect(monthGrid(days, "2027-01", "mike", 100_000).weeks[1].days.slice(0, 2).map((d) => d.pct)).toEqual([-2, 3.06]);
    expect(monthGrid(days, "2027-01").total.pct).toBeUndefined();
  });

  it("steps across years", () => {
    expect([stepMonth("2026-12", 1), stepMonth("2027-01", -1)]).toEqual(["2027-01", "2026-12"]);
  });
});

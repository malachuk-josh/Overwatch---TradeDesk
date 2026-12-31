import { describe, expect, it } from "vitest";
import { emptyState, profitDays } from "../api/_paperLogic.js";
import { monthGrid, openDay, short, stepMonth } from "../src/pnlCalendar.jsx";

const closed = (bot, day, pnl, over = {}) => ({ bot, day, status: "closed", pnl, ...over });

describe("the profit calendar", () => {
  it("counts closed trades on the day they closed, without retired bots or open trades", () => {
    const trades = [closed("jack", "2026-12-31", 1700), closed("scalper", "2026-12-31", -200), closed("scalper", "2026-12-31", 50), closed("coin", "2026-12-31", -900),
      closed("swing", "2026-12-28", 400, { exitAt: "2026-12-31T19:00:00Z" }), { bot: "mike", day: "2026-12-31", status: "open" }];
    expect(profitDays({ ...emptyState(1), trades })).toEqual({ "2026-12-31": { jack: [1700], scalper: [-200, 50], swing: [400] } });
  });

  it("lays a month out in trading weeks with totals", () => {
    const days = { "2026-12-01": { jack: [100] }, "2026-12-04": { jack: [-40], mike: [-10] }, "2026-12-31": { mike: [500] }, "2027-01-04": { jack: [9] } };
    const { weeks, total } = monthGrid(days, "2026-12");
    expect(weeks).toHaveLength(5);
    expect(weeks[0].days[0]).toBeNull(); // December 2026 starts on a Tuesday
    expect(weeks[0]).toMatchObject({ pnl: 50, trades: 3 });
    expect(weeks[4].days[3]).toMatchObject({ day: "2026-12-31", pnl: 500 });
    expect(weeks[4].days[4]).toBeNull();
    expect(total).toEqual({ pnl: 550, trades: 4, open: 0, openPnl: 0, green: 2, red: 1 });
    expect(monthGrid(days, "2026-12", "jack").total).toEqual({ pnl: 60, trades: 2, open: 0, openPnl: 0, green: 1, red: 1 });
    expect(monthGrid({}, "2027-05").weeks[0].days[0].n).toBe(3); // May 2027 starts on a weekend
  });

  it("counts an open trade at its current price on the latest trading day", () => {
    const days = { "2026-12-31": { jack: [100] } }, open = { swing: -44 };
    expect(monthGrid(days, "2026-12", "", open, "2026-12-31").total).toEqual({ pnl: 56, trades: 1, open: 1, openPnl: -44, green: 1, red: 0 });
    const swing = monthGrid(days, "2026-12", "swing", open, "2026-12-31");
    expect(swing.weeks[4]).toMatchObject({ pnl: -44, trades: 0, open: 1 });
    expect(swing.weeks[4].days[3]).toMatchObject({ pnl: -44, trades: 0, open: 1 });
    expect(monthGrid(days, "2026-12", "jack", open, "2026-12-31").total.open).toBe(0);
    expect(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"].map(openDay)).toEqual(["2027-01-01", "2027-01-01", "2027-01-01", "2027-01-04"]);
  });

  it("shortens amounts and steps across years", () => {
    expect([950, 999.6, 1738, 9960, -12400, 0].map(short)).toEqual(["+$950", "+$1.0k", "+$1.7k", "+$10k", "−$12k", "$0"]);
    expect([stepMonth("2026-12", 1), stepMonth("2027-01", -1)]).toEqual(["2027-01", "2026-12"]);
  });
});

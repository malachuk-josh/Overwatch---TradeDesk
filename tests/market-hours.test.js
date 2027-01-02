import { describe, expect, it } from "vitest";
import { closeMinute, closesEarly, dayName, futuresOpen, holidayOn, marketSession } from "../src/marketHours.js";

const year = (y, test) => {
  const out = [];
  for (let at = Date.UTC(y, 0, 1); at < Date.UTC(y + 1, 0, 1); at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    if (test(day)) out.push(day.slice(5));
  }
  return out.join(" ");
};
const at = (et, offset = "-05:00") => new Date(`${et}:00${offset}`);
const label = (...a) => marketSession(at(...a)).label;

describe("market hours", () => {
  it("names a day by how far off it is", () => {
    const from = (today) => dayName("2027-01-04", today);
    expect([from("2027-01-04"), from("2027-01-03"), from("2027-01-02"), from("2027-01-01")]).toEqual(["Today", "Tomorrow", "Monday", "Monday"]);
  });
  it("rings the closing bell at 1 PM on early closes", () => {
    expect([closeMinute("2026-11-27"), closeMinute("2026-11-30")]).toEqual([780, 960]);
  });
  // From nyse.com/markets/hours-calendars, read on 2027-01-01.
  it("matches the NYSE's published calendar", () => {
    expect(year(2027, holidayOn)).toBe("01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24");
    expect(year(2028, holidayOn)).toBe("01-17 02-21 04-14 05-29 06-19 07-04 09-04 11-23 12-25");
    expect(year(2029, holidayOn)).toBe("01-01 01-15 02-19 03-30 05-28 06-19 07-04 09-03 11-22 12-25");
    expect([2027, 2028, 2029].map((y) => year(y, closesEarly))).toEqual(["11-26", "07-03 11-24", "07-03 11-23 12-24"]);
  });

  it("is closed on a holiday and names it", () => {
    expect(marketSession(at("2027-01-01T14:20"))).toEqual({ label: "CLOSED", tone: "off", holiday: "New Year's Day" });
  });

  it("keeps the usual hours on other days", () => {
    expect(["03:59", "04:00", "09:29", "09:30", "15:59", "16:00", "19:59", "20:00"].map((t) => label(`2027-01-04T${t}`)))
      .toEqual(["CLOSED", "PRE-MARKET", "PRE-MARKET", "MARKET OPEN", "MARKET OPEN", "AFTER-HOURS", "AFTER-HOURS", "CLOSED"]);
    expect(label("2027-01-02T12:00")).toBe("CLOSED");
    expect(label("2027-07-06T09:30", "-04:00")).toBe("MARKET OPEN");
  });

  it("closes at 1 PM on a half day", () => {
    expect(["12:59", "13:00", "17:00"].map((t) => label(`2027-11-26T${t}`))).toEqual(["MARKET OPEN", "AFTER-HOURS", "CLOSED"]);
  });

  it("knows when futures trade", () => {
    const open = (...a) => futuresOpen(at(...a));
    expect(["2027-01-04T03:00", "2027-01-04T17:30", "2027-01-04T18:00", "2027-01-08T16:59", "2027-01-08T18:00", "2027-01-09T12:00", "2027-01-10T17:59", "2027-01-10T18:00"].map((t) => open(t)))
      .toEqual([true, false, true, true, false, false, false, true]);
    // New Year's: shut from 5 PM on the 31st until Sunday evening.
    expect(["2026-12-31T16:59", "2026-12-31T18:30", "2027-01-01T12:00", "2027-01-01T19:00", "2027-01-03T18:00"].map((t) => open(t))).toEqual([true, false, false, false, true]);
    // Most holidays: until 1 PM, then back at 6 PM.
    expect(["2027-01-18T12:59", "2027-01-18T13:00", "2027-01-18T18:00"].map((t) => open(t))).toEqual([true, false, true]);
    expect(["2029-12-24T13:14", "2029-12-24T13:15", "2029-12-24T18:30", "2029-12-25T18:30"].map((t) => open(t))).toEqual([true, false, false, true]);
  });
});

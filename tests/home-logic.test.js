import { describe, expect, it } from "vitest";
import { buildBriefing, countdown, currentCall, nextTimedEvent, todayLevels, trackRecord } from "../src/homeLogic.js";

const NOON = new Date("2026-12-22T17:00:00Z"); // 12:00 ET
const thesis = (x = {}) => ({ _id: "t1", _type: "thesis", _dateKey: "2026-12-22", bias: "bullish", headline: "Buyers hold", instrument: "SPY", ...x });

describe("currentCall", () => {
  it("only calls it today's when it was made today in New York", () => {
    expect(currentCall(null, [thesis()], NOON)).toMatchObject({ lean: "bullish", today: true });
    expect(currentCall(null, [thesis({ _dateKey: "2026-12-19" })], NOON).today).toBe(false);
    // 11pm ET on the 21st is already the 22nd in UTC
    expect(currentCall(null, [thesis({ _dateKey: undefined, _ts: Date.parse("2026-12-22T04:00:00Z") })], NOON).today).toBe(false);
  });
  it("never presents a sample as the desk's call", () => {
    expect(currentCall(thesis({ _sample: true }), [thesis({ _sample: true })], NOON)).toBeNull();
  });
});

describe("nextTimedEvent", () => {
  it("skips past, untimed and already released events", () => {
    const events = [
      { date: "2026-12-22", time: "8:30 AM ET", event: "Past" },
      { date: "2026-12-22", time: "Time TBD", event: "Untimed" },
      { date: "2026-12-22", time: "1:00 PM ET", event: "Released", actual: 2 },
      { date: "2026-12-23", time: "8:30 AM ET", event: "Tomorrow" },
      { date: "2026-12-22", time: "2:18 PM ET", event: "Fed" },
    ];
    const n = nextTimedEvent(events, NOON);
    expect(n.event.event).toBe("Fed");
    expect(countdown(n.inMinutes)).toBe("2h 18m");
    expect(nextTimedEvent(events.slice(0, 4), NOON).inMinutes).toBe(20 * 60 + 30);
    expect(nextTimedEvent([], NOON)).toBeNull();
  });
});

describe("todayLevels", () => {
  const tickers = [{ symbol: "SPY", price: 601.4 }, { symbol: "SPX", price: 6010 }];
  const parse = (t) => Number(String(t || "").match(/\d+/)?.[0]) || null;
  it("uses the thesis levels, else SPX pivots, else nothing", () => {
    expect(todayLevels(thesis({ levels: { upside: "606 then more", downside: "594" } }), tickers, null, parse)).toMatchObject({ symbol: "SPY", source: "thesis", rows: [{ label: "Upside", level: 606 }, { label: "Downside", level: 594 }] });
    const pts = { spx: { resistances: [6050], pivot: 6000, supports: [5950] } };
    expect(todayLevels(thesis({ levels: { upside: "prior high" } }), tickers, pts, parse)).toMatchObject({ symbol: "SPX", source: "pivots" });
    expect(todayLevels(null, [], null, parse)).toBeNull();
  });
  it("shows a picked instrument's own levels, never the call's under another name", () => {
    const t = thesis({ levels: { upside: "606" } });
    const board = [...tickers, { symbol: "QQQ", price: 528 }];
    const levels = { pivot: 526, resistances: [531], supports: [522] };
    expect(todayLevels(t, board, null, parse, { symbol: "QQQ", levels })).toMatchObject({ symbol: "QQQ", spot: 528, source: "pivots", rows: [{ level: 531 }, { level: 526 }, { level: 522 }] });
    expect(todayLevels(t, board, { spx: { pivot: 6000 } }, parse, { symbol: "QQQ", levels: null })).toBeNull();
    expect(todayLevels(t, board, null, parse, { symbol: "SPY", levels: null })).toMatchObject({ source: "thesis" });
  });
});

describe("buildBriefing", () => {
  it("says a stale call is stale and leaves out what isn't known", () => {
    const call = { thesis: thesis({ invalidation: "A close below 594" }), lean: "bullish", today: false };
    const b = buildBriefing({ call, levels: null, next: null });
    expect(b.sections.map((s) => s.id)).toEqual(["call", "calendar", "change"]);
    expect(b.sections[0].lines[0]).toMatch(/no new call today/);
    expect(JSON.stringify(b)).not.toMatch(/undefined|NaN|null/);
    expect(JSON.stringify(buildBriefing({}))).not.toMatch(/undefined|NaN|null/);
  });
  it("gives the last session's prices as the last session's when the market is closed", () => {
    const say = (iso) => JSON.stringify(buildBriefing({ tickers: [{ symbol: "SPX", changePct: -0.9 }], levels: { symbol: "SPX", spot: 7265, rows: [] }, now: new Date(iso) }));
    expect(say("2027-01-01T19:46:00-05:00")).toMatch(/Markets are closed today for New Year's Day\. Last session, SPX closed down 0\.9 percent\..*SPX last traded at/);
    expect(say("2027-01-02T10:00:00-05:00")).toMatch(/Stocks aren't open right now\. Last session, SPX closed/);
    expect(say("2027-01-04T10:00:00-05:00")).toMatch(/SPX is down 0\.9 percent\..*SPX is trading at/);
  });
  it("speaks distances the right way round", () => {
    const b = buildBriefing({ levels: { symbol: "SPY", spot: 600, rows: [{ label: "Upside", level: 606 }, { label: "Downside", level: 594 }] } });
    expect(b.sections.find((s) => s.id === "levels").lines.slice(1)).toEqual(["Upside is 606, 6 points above here.", "Downside is 594, 6 points below here."]);
  });
});

describe("trackRecord", () => {
  const g = (result, changePct, x = {}) => thesis({ _outcome: { result, changePct }, ...x });
  it("scores hits and misses, leaves flats out of the rate and samples out entirely", () => {
    const r = trackRecord([
      g("hit", 1.2), g("flat", 0.02), g("hit", -0.9, { bias: "bearish", _persona: "mike" }), g("miss", -1.1), g("hit", 0.4),
      g("miss", -5, { _sample: true }), thesis(),
    ]);
    expect(r).toMatchObject({ total: 5, hit: 3, miss: 1, flat: 1, rate: 75, streak: { n: 2, result: "hit" } });
    expect(r.best.move).toBe(1.2);
    expect(r.worst.move).toBe(-1.1);
    expect(r.results).toEqual(["hit", "miss", "hit", "flat", "hit"]); // oldest first
    expect(r.leads[0]).toMatchObject({ id: "mike", rate: 100 });
  });
  it("has nothing to claim with no graded calls", () => {
    expect(trackRecord([thesis()])).toMatchObject({ total: 0, rate: null, streak: null });
  });
});

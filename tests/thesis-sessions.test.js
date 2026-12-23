import { describe, expect, it } from "vitest";
import { findThesisClose, targetThesisClose, usesCashThesisCalendar } from "../src/thesisSessions.js";

const bar = (key, time = "14:30") => ({ t: Date.parse(key + "T" + time + ":00Z") / 1000, c: 100 });
const snapshot = (requestedAt, ...candles) => ({ requestedAt: Date.parse(requestedAt), candles });
const now = (s) => new Date(s);

describe("stock and ETF thesis grading sessions", () => {
  it.each([
    ["2026-12-24T17:59:59Z", "2026-12-24"],
    ["2026-12-24T18:00:00Z", "2026-12-28"],
    ["2026-12-24T19:00:00Z", "2026-12-28"],
    ["2026-12-25T16:00:00Z", "2026-12-28"],
    ["2026-12-26T20:00:00Z", "2026-12-28"],
    ["2026-12-28T20:59:59Z", "2026-12-28"],
    ["2026-12-28T21:00:00Z", "2026-12-29"],
    ["2026-11-27T18:00:00Z", "2026-11-30"],
    ["2027-12-24T16:00:00Z", "2027-12-27"],
    ["2027-07-06T20:00:00Z", "2027-07-07"],
  ])("targets %s using the holiday calendar", (at, key) => {
    expect(targetThesisClose(Date.parse(at), true)).toEqual({ key, exact: true });
  });

  it("waits for the early close and a fresh request, not merely a populated candle", () => {
    const target = targetThesisClose("2026-12-24T17:59:59Z", true);
    const candle = bar("2026-12-24");
    const stale = snapshot("2026-12-24T17:59:59Z", candle);
    const fresh = snapshot("2026-12-24T18:00:00Z", candle);

    expect(findThesisClose(stale, target, now("2026-12-24T17:59:59Z"))).toBeNull();
    expect(findThesisClose(stale, target, now("2026-12-28T22:00:00Z"))).toBeNull();
    expect(findThesisClose(fresh, target, now("2026-12-24T18:00:01Z"))).toBe(candle);
  });

  it("does not grade an after-close call from the December 24 bar or substitute a later bar", () => {
    const target = targetThesisClose("2026-12-24T19:00:00Z", true);
    const candle = bar("2026-12-28");
    const history = snapshot("2026-12-29T22:00:00Z", bar("2026-12-24"), bar("2026-12-29"));
    expect(findThesisClose(history, target, now("2026-12-29T22:00:00Z"))).toBeNull();
    history.candles.push(candle);
    expect(findThesisClose(history, target, now("2026-12-29T22:00:00Z"))).toBe(candle);
  });

  it("leaves capped, unavailable history ungraded", () => {
    const target = targetThesisClose("2026-12-24T14:30:00Z", true);
    const history = { ...snapshot("2026-12-28T22:00:00Z", bar("2026-12-24")), range: { from: "2026-12-28", capped: true } };
    expect(findThesisClose(history, target, now("2026-12-28T22:00:00Z"))).toBeNull();
  });

  it("keeps non-cash instruments at the previous cutoff and does not apply an expired calendar", () => {
    const target = targetThesisClose("2026-12-24T19:00:00Z", false);
    const candle = bar("2026-12-24");
    const history = { candles: [candle] };
    expect(target).toEqual({ key: "2026-12-24", exact: false });
    expect(findThesisClose(history, target, now("2026-12-24T20:59:59Z"))).toBeNull();
    expect(findThesisClose(history, target, now("2026-12-24T21:00:00Z"))).toBe(candle);
    expect(targetThesisClose("2028-12-22T19:00:00Z", true)).toEqual({ key: "2028-12-22", exact: false });
  });
});

it("supports a US equity from the hot-stock feed even when it drops out of the feed later", () => {
  const known = new Set(["SPY"]);
  const at = "2026-12-24T19:00:00Z";
  const hot = [{ symbol: "ORCL" }];
  const saved = { _cashSession: usesCashThesisCalendar("ORCL", known, null, hot) };
  expect(saved._cashSession).toBe(true);
  expect(targetThesisClose(at, usesCashThesisCalendar("ORCL", known, saved, []))).toEqual({ key: "2026-12-28", exact: true });
  expect(usesCashThesisCalendar("SPY", known, null, [])).toBe(true);
  expect(usesCashThesisCalendar("ES", known, { _cashSession: true }, [{ symbol: "ES" }])).toBe(false);
  expect(usesCashThesisCalendar("UNKNOWN", known, null, [])).toBe(false);
});

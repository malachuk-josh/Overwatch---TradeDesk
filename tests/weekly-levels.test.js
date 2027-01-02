import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchStockLevels, weekClosed } from "../api/desk.js";

const at = (s) => Date.parse(s) / 1000;
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("weekly levels", () => {
  it("start once the week's last session has closed", () => {
    const week = (start, symbol, ...times) => times.map((t) => weekClosed(at(`${start}T05:00:00Z`), symbol, at(t)));
    expect(week("2026-12-14", "SPY", "2026-12-18T21:10:00Z", "2026-12-18T21:20:00Z")).toEqual([false, true]);
    expect(week("2026-12-14", "ES=F", "2026-12-18T22:10:00Z", "2026-12-18T22:20:00Z")).toEqual([false, true]);
    expect(week("2026-12-28", "SPY", "2026-12-31T21:10:00Z", "2026-12-31T21:20:00Z")).toEqual([false, true]); // Friday is New Year's Day
    expect(week("2026-11-23", "SPY", "2026-11-27T18:10:00Z", "2026-11-27T18:20:00Z")).toEqual([false, true]); // closes at 1 PM
    expect(weekClosed(at("2026-12-28T00:00:00Z"), "BTC-USD", at("2027-01-03T12:00:00Z"))).toBe(false);
  });

  it("use the whole week, not the live bar Yahoo adds after it", async () => {
    vi.useFakeTimers({ now: Date.parse("2027-01-01T23:00:00Z"), toFake: ["Date"] });
    const quote = { open: [731.34, 736.55, 728.3], high: [740.47, 739.12, 729.18], low: [724.55, 718.71, 718.71], close: [740.23, 723.41, 723.41] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ chart: { result: [{ timestamp: [at("2026-12-21T05:00:00Z"), at("2026-12-28T05:00:00Z"), at("2026-12-31T21:00:00Z")], indicators: { quote: [quote] } }] } }))));
    expect(await fetchStockLevels("SPY", "w")).toMatchObject({ spot: 723.41, dayHigh: 739.12, dayLow: 718.71, ohlc: { o: 736.55, c: 740.23 } });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonBody, request, response } from "./helpers/http.js";

vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async () => "user_1"),
  redisCmd: vi.fn(async () => 1),
}));

const { default: handler, __resetFeedCaches } = await import("../api/desk.js");
const call = async (operation, payload) => {
  const res = response();
  await handler(request({ body: { operation, payload } }), res);
  return jsonBody(res).data;
};

// Yahoo while futures are shut for a holiday: range=5d comes back with no bars, dates still work.
const yahoo = vi.fn(async (raw) => {
  const url = new URL(String(raw));
  if (!url.hostname.endsWith("finance.yahoo.com")) throw new Error("upstream down");
  const empty = url.searchParams.get("range") === "5d";
  const step = url.searchParams.get("interval") === "1h" ? 3600 : 86400;
  const now = Math.floor(Date.now() / 1000);
  const ts = Array.from({ length: 12 }, (_, i) => now - (13 - i) * step);
  const at = (add) => ts.map((_, i) => 7000 + i * 10 + add);
  // Hourly bars end on the flat placeholder Yahoo adds after the close.
  const flatLast = (q) => (step === 3600 ? Object.fromEntries(Object.entries(q).map(([k, v]) => [k, [...v.slice(0, -1), 7115]])) : q);
  return new Response(JSON.stringify({ chart: { result: [{
    meta: { regularMarketPrice: 7115, chartPreviousClose: 6000, regularMarketTime: now },
    ...(empty ? {} : { timestamp: ts }),
    indicators: { quote: [empty ? {} : flatLast({ open: at(0), high: at(8), low: at(-4), close: at(5) })] },
  }] } }));
});

describe("futures on a holiday", () => {
  beforeEach(() => {
    __resetFeedCaches();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", yahoo);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("still draws the hourly strip and measures the day from the last close", async () => {
    const { tickers: [es] } = await call("market", { watchlist: [{ symbol: "ES", name: "ES" }], stripPeriod: "h" });
    expect(es.histHourly).toHaveLength(7);
    expect(es).toMatchObject({ price: 7115, change: 10 });
  });

  it("still has hourly candles and levels for the level map", async () => {
    expect((await call("history", { symbol: "ES", period: "h" })).candles).toHaveLength(7);
    const levels = await call("stocklevels", { symbol: "ES", period: "h" });
    expect(levels.dayHigh - levels.dayLow).toBe(12);
    expect(levels.supports[0]).toBeLessThan(levels.resistances[0]);
  });
});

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
const scan = (rows) => new Response(JSON.stringify({ data: rows.map((d) => ({ s: `NASDAQ:${d[0]}`, d })) }));
// Only the hot-stock scan answers; every other upstream is down, as on a bad feed day.
const upstream = (hot) => vi.fn(async (url) => {
  if (String(url).includes("/america/scan")) return hot();
  throw new Error("upstream down");
});

describe("hot today", () => {
  beforeEach(() => {
    __resetFeedCaches();
    process.env.KV_REST_API_URL = "https://kv.test";
    process.env.KV_REST_API_TOKEN = "test";
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  });

  it("lists the most-traded stocks and drops rows it can't use", async () => {
    vi.stubGlobal("fetch", upstream(() => scan([
      ["ANT", "Anthropic, PBC Class A", 137.851, -7.1717],
      ["bad symbol", "Nope", 10, 1],
      ["SPCX", "Space Exploration Technologies Corp", 150.35, null],
      ["NOPX", "No price", null, 1],
    ])));
    const market = await call("market", { watchlist: [{ symbol: "SPY", name: "SPY" }] });
    expect(market.hot).toEqual([
      { symbol: "ANT", name: "Anthropic, PBC Class A", price: 137.85, changePct: -7.17 },
      { symbol: "SPCX", name: "Space Exploration Technologies Corp", price: 150.35, changePct: null },
    ]);
  });

  it("still serves the market when the hot feed is down", async () => {
    vi.stubGlobal("fetch", upstream(() => new Response("no", { status: 503 })));
    const market = await call("market", { watchlist: [{ symbol: "SPY", name: "SPY" }] });
    expect(market.hot).toEqual([]);
    expect(Array.isArray(market.tickers)).toBe(true);
  });
});

describe("a thesis on any ticker", () => {
  afterEach(() => { delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; });

  it("uses the stock's own levels, not the S&P's", async () => {
    process.env.KV_REST_API_URL = "https://kv.test";
    process.env.KV_REST_API_TOKEN = "test";
    const live = { _meta: { quality: "live", sources: [] } };
    const thesis = await call("thesis", {
      market: { ...live, tickers: [{ symbol: "ANT", price: 137.85 }] },
      news: live,
      points: { ...live, spx: { pivot: 6000, resistances: [6030], supports: [5980] } },
      instrument: "ANT",
      focusLevels: { spot: 137.85, pivot: 139.82, resistances: [146.5], supports: [135.12] },
    });
    expect(thesis.instrument).toBe("ANT");
    expect(thesis.levels.action).toContain("140");
    expect(thesis.levels.upside).toBe("146.5");
    expect(JSON.stringify(thesis.levels)).not.toContain("6000");
  });
});

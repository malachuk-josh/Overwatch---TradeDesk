import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import deskHandler, { __resetFeedCaches, FEED_MAX_AGE_MS, structureCalendarStatus } from "../api/desk.js";
import { jsonBody, request, response } from "./helpers/http.js";

const yahooChart = () => ({
  chart: {
    result: [{
      meta: {
        regularMarketPrice: 500,
        chartPreviousClose: 490,
        regularMarketTime: 1_800_000_000,
        regularMarketOpen: 495,
        regularMarketDayLow: 494,
        regularMarketDayHigh: 505,
      },
      indicators: { quote: [{ open: [495, 496], high: [505, 506], low: [494, 493], close: [490, 500] }] },
    }],
  },
});

const scanRow = (symbol) => ({ s: symbol, d: ["SPY", "SPDR", 495, 500, 1.2, 6, 506, 493] });

const fearPayload = () => ({
  fear_and_greed: { score: 42, rating: "fear", timestamp: "2026-12-01T15:00:00.000Z", previous_close: 40, previous_1_week: 30, previous_1_month: 55, previous_1_year: 60 },
  put_call_options: { score: 40, rating: "fear", data: [{ y: 0.8 }] },
  junk_bond_demand: { score: 20, rating: "fear", data: [{ y: 1.2 }] },
  safe_haven_demand: { score: 35, rating: "fear", data: [{ y: 0.4 }] },
  market_momentum_sp500: { score: 60, rating: "greed", data: [{ y: 500 }] },
  stock_price_breadth: { score: 30, rating: "fear", data: [{ y: 1 }] },
  market_volatility_vix: { score: 50, rating: "neutral", data: [{ y: 16 }] },
});

const runMarket = async () => {
  const res = response();
  await deskHandler(request({
    body: { operation: "market", payload: { watchlist: [{ symbol: "SPY", name: "SPDR S&P 500 ETF" }] } },
  }), res);
  expect(res.statusCode).toBe(200);
  return jsonBody(res).data;
};

describe("unofficial feed fallbacks", () => {
  beforeEach(() => {
    delete process.env.CLERK_SECRET_KEY;
    delete process.env.FINNHUB_API_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    __resetFeedCaches();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetFeedCaches();
  });

  it("does not swap the tape for the sample board when the scanner is down but Yahoo answers", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const u = String(url);
      if (u.includes("query2.finance.yahoo.com")) return new Response(JSON.stringify(yahooChart()), { status: 200 });
      throw new Error(`down ${u}`);
    }));
    const data = await runMarket();
    expect(data.summary).not.toMatch(/sample tape/i);
    expect(data.asOf).not.toMatch(/sample/i);
    expect(data.tickers[0].symbol).toBe("SPY");
    expect(data.tickers[0].price).toBeCloseTo(500, 0);
    expect(data.sectorFeed).toBe("sample");
    expect(data.fearGreed.feedQuality).toBe("sample");
    expect(data._meta.quality).not.toBe("live");
    expect(data._meta.sources.some((source) => source.quality === "sample")).toBe(true);
  });

  it("serves a timestamped last-good scan and Fear & Greed read instead of sample data", async () => {
    let live = true;
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const u = String(url);
      if (!live) throw new Error(`down ${u}`);
      if (u.includes("scanner.tradingview.com")) {
        return new Response(JSON.stringify({ data: [scanRow("AMEX:SPY")] }), { status: 200 });
      }
      if (u.includes("fearandgreed")) return new Response(JSON.stringify(fearPayload()), { status: 200 });
      if (u.includes("query2.finance.yahoo.com")) return new Response(JSON.stringify(yahooChart()), { status: 200 });
      throw new Error(`unrouted ${u}`);
    }));
    const first = await runMarket();
    expect(first.fearGreed.score).toBe(42);
    expect(first.fearGreed.feedQuality).toBe("live");
    __resetFeedCaches({ memory: false });
    live = false;
    const second = await runMarket();
    expect(second.fearGreed.feedQuality).toBe("stale");
    expect(second.fearGreed.cachedAt).toEqual(expect.any(String));
    expect(second.fearGreed.source).not.toMatch(/sample/i);
    expect(second.tickers[0].source).toBe("scanner-cache");
    expect(second.quoteFeed).toBe("stale");
    expect(second._meta.quality).toBe("stale");
    expect(second.summary).not.toMatch(/sample tape/i);
  });

  it("keeps a last-good feed for hours, not a minute", () => {
    expect(FEED_MAX_AGE_MS).toBe(18 * 60 * 60 * 1000);
    expect(FEED_MAX_AGE_MS).toBeGreaterThan(5 * 60 * 1000);
  });

  it("flags the structural calendar once it has no future events", () => {
    const current = structureCalendarStatus(new Date("2026-12-01T16:00:00Z"));
    expect(current.stale).toBe(false);
    expect(current.futureFomc).toBeGreaterThan(0);
    expect(current.throughYear).toBe(2027);
    const exhausted = structureCalendarStatus(new Date("2028-01-03T16:00:00Z"));
    expect(exhausted.stale).toBe(true);
    expect(exhausted.futureFomc).toBe(0);
    expect(exhausted.message).toMatch(/no future/i);
  });

  it("requires the cron secret and does not call upstream without it", async () => {
    const fetchMock = vi.fn(() => {
      throw new Error("cron must not reach upstream");
    });
    vi.stubGlobal("fetch", fetchMock);
    const denied = response();
    await deskHandler(request({ method: "GET", query: { op: "algocron" } }), denied);
    expect(denied.statusCode).toBe(401);
    expect(jsonBody(denied).code).toBe("unauthorized");
    expect(fetchMock).not.toHaveBeenCalled();

    process.env.CRON_SECRET = "desk-cron-test";
    const unstored = response();
    await deskHandler(request({
      method: "GET",
      query: { op: "algocron" },
      headers: { authorization: "Bearer desk-cron-test" },
    }), unstored);
    expect(unstored.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonBody, request, response } from "./helpers/http.js";

let saved;
vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  redisCmd: vi.fn(async ([, key]) => (key === "overwatch:paper:v1" ? saved : null)),
}));
const { default: handler } = await import("../api/paper.js");
const { emptyState } = await import("../api/_paperLogic.js");

const call = async (edition, secret = "letters") => {
  const res = response();
  await handler(request({ method: "GET", query: { op: "recap", edition }, headers: { authorization: `Bearer ${secret}` } }), res);
  return { code: res.statusCode, ...jsonBody(res) };
};
const trade = (bot, over = {}) => ({
  id: `t-${bot}`, bot, day: "2027-01-05", status: "closed", symbol: "SPY", strike: 500, side: "long", qty: 20, entry: 2, exit: 3,
  how: "target", pnl: 2000, r: 1, reason: "Flows <script>alert(1)</script>", ...over,
});

describe("the newsletters' paper trading section", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-05T17:00:00-05:00"));
    vi.stubEnv("ARCHIVE_INGEST_SECRET", "letters");
    vi.stubEnv("CRON_SECRET", "cron");
    const state = emptyState(1);
    state.trades = [trade("jack"), trade("mike", { side: "short", exit: 1, how: "floor", pnl: -2000, r: -1 }), trade("connors", { status: "void" })];
    state.days = { "2027-01-05": { jack: { action: "long" }, jesse: { action: "pass", reason: "No confirmation." }, ptj: { action: "long", refused: "the stop is too tight (0.02%)" }, scalperAlerts: true } };
    saved = JSON.stringify(state);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("covers today in the wrap, from the record alone", async () => {
    const { code, data } = await call("wrap");
    expect(code).toBe(200);
    expect(data).toMatchObject({ day: "2027-01-05", dayProfit: 0 });
    expect(data.trades.map((t) => [t.bot, t.contract, t.profit])).toEqual([["Jack", "SPY 500 call", 2000], ["Cousin Mike", "SPY 500 put", -2000]]);
    expect(data.satOut.map((s) => s.bot)).toEqual(["Uncle Jesse", "Coach Paul"]);
    expect(data.html).toContain("+$2,000");
    expect(data.html).toContain("-$2,000");
  });

  it("lists a swing trade each day it's held, and its profit only on the day it closes", async () => {
    const state = JSON.parse(saved);
    state.trades.push(trade("swing", { day: "2027-01-04", swing: true, status: "open", exit: undefined, pnl: undefined }), trade("coin"));
    saved = JSON.stringify(state);
    const row = (d) => d.trades.find((t) => t.bot === "Desk Swing Trader");
    let { data } = await call("wrap");
    expect(row(data)).toMatchObject({ profit: null, ended: "still open" });
    expect(data.trades).toHaveLength(3); // the retired coin flip is left out
    Object.assign(state.trades.at(-2), { status: "closed", exit: 3, pnl: 900, how: "desk", exitAt: "2027-01-05T16:00:00Z" });
    saved = JSON.stringify(state);
    ({ data } = await call("wrap"));
    expect(row(data)).toMatchObject({ profit: 900, ended: "closed by the desk" });
    expect(data.dayProfit).toBe(900);
  });

  it("covers the last session before today in the pre-market letter", async () => {
    expect((await call("premarket")).data.day).toBeNull();
    vi.setSystemTime(new Date("2027-01-06T07:00:00-05:00"));
    const { data } = await call("premarket");
    expect(data.html).toContain("Last session, Tue, Jan 5");
  });

  it("is safe to paste into an email and always says it's simulated", async () => {
    const full = (await call("wrap")).data.html;
    saved = null;
    const first = (await call("premarket")).data.html;
    expect(first).toContain("hasn't started");
    for (const html of [full, first]) {
      expect(html).not.toMatch(/<script|<style|<svg|undefined|NaN|\bnull\b/);
      expect(html).toContain("fake money");
      expect(html).toContain("No real money is traded");
    }
  });

  it("opens only with the newsletter secret", async () => {
    expect((await call("wrap", "cron")).code).toBe(401);
    expect((await call("weekly")).code).toBe(400);
    vi.stubEnv("ARCHIVE_INGEST_SECRET", "");
    expect((await call("wrap", "")).code).toBe(401);
  });
});

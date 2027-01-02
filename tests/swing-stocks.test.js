import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RULES, earningsProblem, pickContract, planProblem, swingPlace } from "../api/_paperLogic.js";
import { KEYTERMS } from "../api/voice.js";
import { paperSection } from "../api/_deskReads.js";
import { emptyState } from "../api/_paperLogic.js";
import { SWING_STOCKS, SWING_SYMBOLS } from "../src/swingStocks.js";
import { normalizeForSpeech } from "../src/voice/normalize.js";

describe("the swing trader's stocks", () => {
  it("are the owner's 20, and the rules use exactly them", () => {
    expect([...SWING_SYMBOLS].sort()).toEqual(["AAPL", "AMD", "AMZN", "ANT", "AVGO", "GOOGL", "HOOD", "INTC", "META", "MSFT", "MSTR", "MU", "NFLX", "NVDA", "ORCL", "PLTR", "SMCI", "SOFI", "SPCX", "TSLA"]);
    expect(RULES.swing.symbols).toEqual(["SPY", "QQQ", ...SWING_SYMBOLS]);
    expect(planProblem({ side: "long", symbol: "GLD", stop: 95, target: 110 }, { last: 100 }, RULES.swing)).toBe("not a symbol the desk trades");
    expect(planProblem({ side: "long", symbol: "MU", stop: 95, target: 110 }, { last: 100 }, RULES.swing)).toBeNull();
    expect(planProblem({ side: "long", symbol: "MU", stop: 99, target: 102 }, { last: 100 })).toBe("not a symbol the desk trades");
  });
  it("are all on the app's board and quoted live", () => {
    const app = readFileSync("src/App.jsx", "utf8"), desk = readFileSync("api/desk.js", "utf8");
    const live = desk.slice(desk.indexOf("const FINNHUB_RT_SYMBOLS"), desk.indexOf("const REALTIME_CRYPTO"));
    for (const s of SWING_SYMBOLS) { expect(app).toContain(`{ symbol: "${s}", name: `); expect(live).toContain(`"${s}"`); }
  });
  it("are known to the voice desk, which says their names and hears them", async () => {
    const { how } = await paperSection({ section: "rules" }, { state: emptyState(1), prices: {} });
    for (const s of SWING_STOCKS) { expect(how).toContain(`${s.symbol} ${s.name}`); expect(normalizeForSpeech(`I like ${s.symbol} here.`)).not.toContain(s.symbol); }
    expect(KEYTERMS.length).toBeLessThanOrEqual(46); // Deepgram takes 50, and the board's own symbols ride along
    for (const k of ["Anthropic", "Palantir", "Micron", "SpaceX"]) expect(KEYTERMS).toContain(k);
  });
  it("takes the nearest strike the 2% can pay for", () => {
    const c = (strike, ask) => ({ contract: `MU${strike}`, strike, expiry: "2027-02-05", bid: ask - 0.2, ask, last: ask - 0.1 });
    expect(pickContract([c(670, 53), c(680, 47), c(690, 42), c(700, 38)], { last: 680 }, 100_000)).toMatchObject({ strike: 700, qty: 1, risk: 1900 });
    expect(pickContract([c(680, 47)], { last: 680 }, 100_000).refused).toMatch(/costs too much/);
  });
  it("gives the index its own place", () => {
    expect([swingPlace([], "NVDA"), swingPlace(["AMD", "MU", "ANT", "META"], "NVDA"), swingPlace(["AMD", "MU", "ANT", "META"], "QQQ"), swingPlace(["QQQ"], "SPY"), swingPlace(["NVDA"], "SPY"), swingPlace(["QQQ", "MU"], "MU")])
      .toEqual([null, "already in 4 stocks, and the last place is for an index", null, "the index place is taken by QQQ", null, "already in a MU trade"]);
  });
  it("knows when a report is too close", () => {
    expect([earningsProblem("2027-02-24", "2027-01-05"), earningsProblem("2027-01-05", "2027-01-05"), earningsProblem(undefined, "2027-01-05")])
      .toEqual([null, "it reports earnings on Jan 5", "its next earnings date isn't known"]);
  });
});

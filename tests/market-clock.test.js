import { describe, expect, it } from "vitest";
import { dateSnapshot, marketClock, newsTiming, priceFrom } from "../api/_marketClock.js";
import { marketSection } from "../api/_deskReads.js";
import { DESK_LEADS, chatRequest, latestUserContent } from "../api/voice.js";

const at = (iso) => marketClock(Date.parse(iso));
const sec = (iso) => Date.parse(iso) / 1000;
const NEW_YEAR = "2027-01-01T19:46:00-05:00";

describe("the market clock the leads are given", () => {
  it("knows New Year's Day is a holiday, when everything last traded and when it reopens", () => {
    const { text } = at(NEW_YEAR);
    expect(text).toContain("It is Friday, January 1, 2027, 7:46 PM ET.");
    expect(text).toContain("US stocks and options: CLOSED all day for New Year's Day. The last session ended Thursday, December 31 at 4:00 PM ET. The next one opens Monday, January 4 at 9:30 AM ET.");
    expect(text).toContain("CLOSED. They last traded Thursday, December 31 at 5:00 PM ET and reopen Sunday, January 3 at 6:00 PM ET.");
  });
  it("covers the open, before and after hours, weekends, half days and holidays futures trade on", () => {
    expect(at("2027-01-04T10:00:00-05:00").text).toMatch(/options: OPEN\.[\s\S]*copper\): OPEN\./);
    expect(at("2027-01-04T08:00:00-05:00").text).toMatch(/not open yet \(pre-market\).*ended Thursday, December 31 at 4:00 PM.*opens today at 9:30 AM/);
    expect(at("2027-01-04T16:30:00-05:00").text).toMatch(/CLOSED for the day.*ended today at 4:00 PM.*opens Tuesday, January 5/);
    expect(at("2027-01-09T12:00:00-05:00").text).toMatch(/CLOSED for the weekend.*Friday, January 8/);
    expect(at("2027-01-10T19:00:00-05:00").text).toMatch(/CLOSED for the weekend[\s\S]*copper\): OPEN[\s\S]*Only futures and crypto are moving/);
    expect(at("2026-11-27T10:00:00-05:00").text).toMatch(/closing early today at 1:00 PM/);
    const mlk = at("2027-01-18T11:00:00-05:00");
    expect([mlk.stocks.open, mlk.futures.open]).toEqual([false, true]);
    expect(mlk.text).toContain("CLOSED all day for Martin Luther King Jr. Day");
    expect(at("2027-07-06T10:00:00-04:00").text).toMatch(/10:00 AM ET/); // daylight time
  });
  it("says which session a price is from, and nothing when it's live", () => {
    const shut = at(NEW_YEAR), open = at("2027-01-04T10:00:00-05:00");
    expect(["CL", "SPY", "US10Y", "BTC"].map((s) => priceFrom(s, shut))).toEqual(["Thu, Dec 31 close", "Thu, Dec 31 close", "Thu, Dec 31 close", ""]);
    expect(["CL", "SPY"].map((s) => priceFrom(s, open))).toEqual(["", ""]);
  });
  it("never calls a price saved before the bell the close, or a saved one live", () => {
    const evening = at("2027-01-04T19:00:00-05:00"), age = (iso) => (evening.now - Date.parse(iso)) / 1000;
    expect(priceFrom("SPY", evening, age("2027-01-04T10:30:00-05:00"))).toMatch(/^saved copy from Mon, Jan 4, 10:30 AM ET/);
    expect(priceFrom("SPY", evening, age("2027-01-04T16:05:00-05:00"))).toMatch(/^saved copy/); // 15 minutes behind: still before the bell
    expect(priceFrom("SPY", evening, age("2027-01-04T16:30:00-05:00"))).toBe("Mon, Jan 4 close");
    for (const s of ["CL", "BTC"]) expect(priceFrom(s, evening, 3600)).toMatch(/^saved copy from Mon, Jan 4, 6:00 PM ET/);
    const out = dateSnapshot({ board: [{ s: "SPY", px: 1, age: age("2027-01-04T10:30:00-05:00") }, { s: "QQQ", px: 2 }], sectors: [{ n: "Energy" }] }, evening);
    expect(out.board[0]).not.toHaveProperty("age");
    expect([out.board[0].from, out.sectors[0].from].every((x) => x.startsWith("saved copy"))).toBe(true);
    expect(out.board[1].from).toBe("Mon, Jan 4 close");
  });
  it("marks saved and sample prices in what the leads look up", async () => {
    const board = async (market) => (await marketSection({ section: "board" }, { deskSnapshot: async () => ({ market, news: {}, points: {} }) }, at("2027-01-04T19:00:00-05:00"))).tickers[0].from;
    expect(await board({ quoteFeed: "stale", tickers: [{ symbol: "SPY", source: "scanner-cache", delaySec: 30600 }] })).toMatch(/^saved copy from Mon, Jan 4, 10:30 AM/);
    expect(await board({ quoteFeed: "sample", tickers: [{ symbol: "SPY" }] })).toMatch(/sample data/);
  });
  it("flags news that came out after the markets last traded", () => {
    const shut = at(NEW_YEAR);
    expect(newsTiming(sec("2027-01-01T18:45:00-05:00"), shut)).toEqual({ published: "Fri, Jan 1, 6:45 PM ET", notTradedYetBy: "stocks and futures" });
    expect(newsTiming(sec("2026-12-31T16:30:00-05:00"), shut).notTradedYetBy).toBe("stocks");
    expect(newsTiming(sec("2026-12-31T11:00:00-05:00"), shut).notTradedYetBy).toBeUndefined();
    expect(newsTiming(undefined, shut)).toEqual({});
  });
});

describe("what reaches the leads", () => {
  const context = {
    board: [{ s: "CL", px: 80.87, chg: 5.91 }, { s: "BTC", px: 46659, chg: -1.45 }], sectors: [{ n: "Energy", chg: 1 }], vix: { spot: 17.7 },
    headlines: [{ title: "New strikes on Iran", at: sec("2027-01-01T18:45:00-05:00") }],
  };
  it("dates the oil price and the Iran headline on the holiday", () => {
    const content = latestUserContent({ text: "Just checking in", context, clock: at(NEW_YEAR) });
    expect(content).toContain("CLOSED all day for New Year's Day");
    expect(content).toContain('{"s":"CL","px":80.87,"chg":5.91,"from":"Thu, Dec 31 close"}');
    expect(content).toContain('{"s":"BTC","px":46659,"chg":-1.45}');
    expect(content).toContain('"notTradedYetBy":"stocks and futures"');
  });
  it("gives every lead the clock and the rules, with or without a snapshot", () => {
    for (const lead of DESK_LEADS) {
      const body = chatRequest({ lead, history: [], content: latestUserContent({ text: "hi", handoff: null, clock: at(NEW_YEAR) }) });
      expect(body.system[0].text).toContain("WHAT'S OPEN AND WHAT'S OLD");
      expect(body.messages[0].content).toContain("CLOSED all day for New Year's Day");
    }
  });
  it("leaves odd snapshots alone", () => {
    for (const odd of [null, "x", [], { board: "no", headlines: [null] }]) expect(() => dateSnapshot(odd, at(NEW_YEAR))).not.toThrow();
  });
  it("dates what they look up, and never passes the fetch time off as the price's", async () => {
    const desk = {
      deskSnapshot: async () => ({ market: { asOf: "7:46 PM ET", tickers: [{ symbol: "CL", price: 80.87 }], sectors: [], _meta: { asOf: "7:46 PM ET" } }, news: { headlines: [{ title: "Iran", providerPublishTime: context.headlines[0].at }] }, points: {} }),
      fetchSectorRotation: async () => null, fetchStockLevels: async () => ({ pivot: 1, asOf: "7:46 PM ET" }),
    };
    const read = async (input) => JSON.stringify(await marketSection(input, desk, at(NEW_YEAR)));
    expect(await read({ section: "board" })).toContain('"from":"Thu, Dec 31 close"');
    expect(await read({ section: "news" })).toContain('"notTradedYetBy":"stocks and futures"');
    for (const input of [{ section: "board" }, { section: "sectors" }, { section: "levels", symbol: "NVDA" }]) {
      const text = await read(input);
      expect(text).toContain("New Year's Day");
      expect(text).not.toContain('"asOf":"7:46 PM ET"');
    }
  });
});

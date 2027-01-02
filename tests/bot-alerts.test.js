import { describe, expect, it } from "vitest";
import { standing, swingAlerts } from "../api/_botAlerts.js";
import { alertSide, alertSymbols, mergeBotAlerts } from "../src/botAlerts.js";

const mine = { id: "m1", symbol: "SPY", level: 1, triggered: false };
const remote = [{ id: "bot-jack-1-0", by: "jack", symbol: "SPY", level: 740 }];

describe("bot alerts on this device", () => {
  it("adds new ones and leaves yours alone", () => {
    expect(mergeBotAlerts([mine], remote)).toEqual([mine, { ...remote[0], account: true, triggered: false }]);
  });
  it("changes nothing when already in step, and keeps a fired one fired", () => {
    const local = [mine, { ...remote[0], account: true, triggered: true }];
    expect(mergeBotAlerts(local, remote)).toBe(local);
  });
  it("drops ones removed from the account but never yours", () => {
    expect(mergeBotAlerts([mine, { ...remote[0], account: true }], [])).toEqual([mine]);
  });
  it("keeps one that fired until you clear it", () => {
    const fired = { ...remote[0], account: true, triggered: true };
    expect(mergeBotAlerts([fired], [])).toEqual([fired]);
  });
  it("doesn't bring back one you just removed", () => {
    const local = [mine];
    expect(mergeBotAlerts(local, remote, new Set(["bot-jack-1-0"]))).toBe(local);
  });
});

describe("what an armed alert needs", () => {
  it("asks for each waiting symbol once, and never one the server would refuse", () => {
    expect(alertSymbols([mine, { ...mine, id: "2" }, { symbol: "TSLA" }, { symbol: "NVDA", triggered: true }, { symbol: "not a ticker" }])).toEqual(["SPY", "TSLA"]);
  });
  it("waits for a price before deciding which way is a cross", () => {
    expect([alertSide(300, 250), alertSide(300, 350), alertSide(300, NaN), alertSide(300, 0)]).toEqual(["above", "below", "", ""]);
  });
});

describe("which bot alerts still count", () => {
  const at = (s) => Date.parse(s), armedAt = at("2026-12-31T10:15:00-05:00");
  const left = (trades, now, by = "jack", armed = armedAt) => standing([{ id: "a", by, symbol: "QQQ", level: 640, armedAt: armed }], trades, at(now)).length;
  const trade = (o) => ({ bot: "jack", day: "2026-12-31", ...o });
  it("clears them when the bot's trade closes", () => {
    expect(left([trade({ status: "open" })], "2026-12-31T14:00:00-05:00")).toBe(1);
    expect(left([trade({ status: "closed", exitAt: "2026-12-31T19:20:00Z" })], "2026-12-31T14:21:00-05:00")).toBe(0);
    expect(left([trade({ status: "closed", day: "2026-12-30", exitAt: "2026-12-30T19:20:00Z" })], "2026-12-31T14:21:00-05:00")).toBe(1); // yesterday's trade
  });
  it("clears them at the closing bell if it passed or never filled", () => {
    for (const trades of [[], [trade({ status: "void" })]]) expect([left(trades, "2026-12-31T15:59:00-05:00"), left(trades, "2026-12-31T16:00:00-05:00"), left(trades, "2027-01-04T10:00:00-05:00")]).toEqual([1, 0, 0]);
    expect(left([], "2026-11-27T13:00:00-05:00", "jack", at("2026-11-27T10:15:00-05:00"))).toBe(0); // a 1 PM close
  });
  it("keeps the swing trade's overnight, and for days, until it closes", () => {
    const swing = (o) => [{ bot: "swing", day: "2026-12-31", symbol: "QQQ", stop: 680, target: 640, ...o }, trade({ status: "closed", exitAt: "2026-12-31T20:00:00Z" })];
    for (const now of ["2026-12-31T20:00:00-05:00", "2027-01-02T12:00:00-05:00", "2027-01-08T15:00:00-05:00"]) expect(left(swing({ status: "open" }), now, "swing")).toBe(1);
    expect(left(swing({ status: "closed", exitAt: "2027-01-08T20:30:00Z" }), "2027-01-08T15:31:00-05:00", "swing")).toBe(0);
    // Another swing trade still on doesn't keep a closed one's alerts.
    expect(left([...swing({ status: "closed", exitAt: "2027-01-08T20:30:00Z" }), { bot: "swing", status: "open", symbol: "SPY", stop: 1, target: 2 }], "2027-01-08T15:31:00-05:00", "swing")).toBe(0);
  });
  it("points the swing trade's stop and target the right way", () => {
    const t = { symbol: "SPY", stop: 490, target: 520 };
    expect(swingAlerts({ ...t, side: "long" }).map((a) => [a.level, a.dir])).toEqual([[490, "below"], [520, "above"]]);
    expect(swingAlerts({ symbol: "SPY", stop: 520, target: 490, side: "short" }).map((a) => [a.level, a.dir])).toEqual([[520, "above"], [490, "below"]]);
  });
});

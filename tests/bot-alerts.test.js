import { describe, expect, it } from "vitest";
import { mergeBotAlerts } from "../src/botAlerts.js";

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
  it("doesn't bring back one you just removed", () => {
    const local = [mine];
    expect(mergeBotAlerts(local, remote, new Set(["bot-jack-1-0"]))).toBe(local);
  });
});

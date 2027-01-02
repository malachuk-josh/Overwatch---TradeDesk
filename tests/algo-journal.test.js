import { describe, expect, it } from "vitest";
import { algoResolveEntry } from "../api/desk.js";

const at = (s) => Date.parse(s) / 1000;
const bar = (t, o, range = 1) => ({ t: at(t), o, h: o + range, l: o - range, c: o });
const last = "2026-12-18T20:30:00Z", monday = "2026-12-21T14:30:00Z"; // Friday's 3:30 PM bar, and Monday's open
const signal = () => ({ interval: "1h", side: "long", signalTs: at(last), sl: 90, tp: 130, endHour: 16, status: "open", fillPx: null });

describe("the signal journal", () => {
  it("fills the day's last signal at the next session's open, not at a placeholder after the close", () => {
    const e = signal(), close = bar("2026-12-18T21:00:00Z", 100, 0);
    expect(algoResolveEntry(e, [bar(last, 100), close])).toBe(false);
    algoResolveEntry(e, [bar(last, 100), close, bar(monday, 103)]);
    expect(e).toMatchObject({ status: "open", fillPx: 103, fillTs: at(monday) });
  });
  it("voids a signal the bars no longer reach back to", () => {
    const e = signal();
    algoResolveEntry(e, [bar(monday, 103)]);
    expect(e).toMatchObject({ status: "void", fillPx: null });
  });
});

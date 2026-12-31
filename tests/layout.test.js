import { describe, expect, it } from "vitest";
import { saveSplit, savedSplit, shownTab, tabsFor } from "../src/layout.js";
import { runDeskTool } from "../api/_deskTools.js";

const store = (o = {}) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => { o[k] = v; } });

describe("which tabs show", () => {
  it("keeps Today to phones", () => {
    expect(tabsFor(true)[0]).toBe("today");
    expect(tabsFor(false)).not.toContain("today");
    expect(shownTab("today", "news", true)).toBe("today");
    expect(shownTab("today", "news", false)).toBe("pulse");
    expect(shownTab("today", "pulse", false)).toBe("news");
    expect(shownTab("thesis", "news", false)).toBe("thesis");
  });

  it("opens in split view until it's turned off, then remembers", () => {
    const s = store();
    expect(savedSplit(s)).toBe("news");
    expect(savedSplit(s, "news")).toBe("pulse");
    saveSplit(s, null);
    expect(savedSplit(s)).toBe(null);
    saveSplit(s, "calendar");
    expect(savedSplit(s)).toBe("calendar");
    expect(savedSplit(store({ "overwatch:split": "today" }))).toBe("news");
  });

  it("tells a desk lead there's no Today on a computer", () => {
    const run = (today) => JSON.stringify(runDeskTool("open_view", { view: "today" }, { context: { nav: { today } }, lead: "jack" }));
    expect(run(false)).toContain("only in the phone app");
    expect(run(true)).toContain("Opened Today");
  });
});

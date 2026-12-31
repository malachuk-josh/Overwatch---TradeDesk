import { describe, expect, it } from "vitest";
import { opensRight, placeOf, saveSplit, savedSplit, shownTab, startLayout, subKey, tabsFor, viewOn } from "../src/layout.js";
import { VIEWS, runDeskTool } from "../api/_deskTools.js";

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
    expect(savedSplit(s)).toBe("thesis");
    expect(savedSplit(s, "thesis")).toBe("pulse");
    saveSplit(s, null);
    expect(savedSplit(s)).toBe(null);
    saveSplit(s, "calendar");
    expect(savedSplit(s)).toBe("calendar");
    expect(savedSplit(store({ "overwatch:split": "today" }))).toBe("thesis");
  });

  it("starts a computer on Pulse beside Bots once, keeping what someone chose", () => {
    const start = (o, width = 1440) => { startLayout(store(o), width); return o; };
    expect(start({})).toMatchObject({ "overwatch:split": "thesis", "overwatch:thesis:toolview:right": '"bots"' });
    expect(start({ "overwatch:split": "news", "overwatch:tab": "thesis" })).toMatchObject({ "overwatch:split": "thesis", "overwatch:tab": "pulse" });
    for (const kept of ["off", "calendar"]) expect(start({ "overwatch:split": kept })).toEqual({ "overwatch:split": kept, "overwatch:start": "bots" });
    expect(start({ "overwatch:start": "bots", "overwatch:split": "news" })["overwatch:split"]).toBe("news");
    expect(start({}, 390)).toEqual({});
  });

  it("opens a page on the side asked for, or where it already is", () => {
    const split = { tab: "pulse", splitTab: "thesis", wide: true };
    expect(opensRight("news", "right", split)).toBe(true);
    expect(opensRight("news", undefined, split)).toBe(false);
    expect(opensRight("thesis", undefined, split)).toBe(true);
    expect(opensRight("thesis", "left", split)).toBe(false);
    expect(opensRight("news", "right", { ...split, wide: false })).toBe(false);
  });

  it("names what's on each side the way the leads open it", () => {
    const s = store({ [subKey("thesis", true)]: '"bots"' });
    expect([viewOn(s, "pulse"), viewOn(s, "thesis", true), viewOn(s, "thesis"), viewOn(s, "archives")]).toEqual(["pulse", "lab-bots", "lab-thesis", "library-journal"]);
    for (const view of Object.keys(VIEWS)) expect(Boolean(placeOf(view))).toBe(!["alerts", "notes", "memory", "settings"].includes(view));
  });

  it("lets a lead pick a side only where there's room for two", () => {
    const run = (input, nav) => runDeskTool("open_view", input, { context: { nav }, lead: "jack" });
    expect(run({ view: "news", side: "right" }, { canSplit: true })).toMatchObject({ ok: true, action: { view: "news", side: "right" }, result: "Opened News Intel on the right." });
    expect(run({ view: "news", side: "right" }, { canSplit: false }).ok).toBe(false);
    expect(run({ view: "news", side: "up" }, { canSplit: true }).action).toEqual({ action: "view", view: "news" });
    expect(run({ view: "alerts", side: "right" }, {}).action).toEqual({ action: "view", view: "alerts" });
  });

  it("tells a desk lead there's no Today on a computer", () => {
    const run = (today) => JSON.stringify(runDeskTool("open_view", { view: "today" }, { context: { nav: { today } }, lead: "jack" }));
    expect(run(false)).toContain("only in the phone app");
    expect(run(true)).toContain("Opened Today");
  });
});

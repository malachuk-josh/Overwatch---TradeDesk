/**
 * Which tabs show, and what this device remembers. Today is the phone's home screen only; a computer
 * opens in split view until its owner turns that off.
 */
export const PHONE_MAX = 760;
export const SPLIT_MIN = 1024;
export const TAB_IDS = ["today", "pulse", "news", "calendar", "thesis", "archives"];
const SPLIT_KEY = "overwatch:split";

export const tabsFor = (phone) => (phone ? TAB_IDS : TAB_IDS.filter((id) => id !== "today"));

/** The tab to put on screen for the one that's stored: a computer has no Today, so it shows Market Pulse. */
export const shownTab = (tab, splitTab, phone) => (phone || tab !== "today" ? tab : splitTab === "pulse" ? "news" : "pulse");

/** The right-hand pane nobody has chosen yet: the Lab, unless that is already on the left. */
export const defaultSplit = (tab) => (tab === "thesis" ? "pulse" : "thesis");

/** The right-hand pane: null when its owner turned split view off. */
export const savedSplit = (store, tab = "") => {
  const saved = store.getItem(SPLIT_KEY);
  if (saved === "off") return null;
  return tabsFor(false).includes(saved) ? saved : defaultSplit(tab);
};
export const saveSplit = (store, splitTab) => store.setItem(SPLIT_KEY, splitTab || "off");

/** Where a pane keeps the page picked inside the Lab or the Library. The right-hand pane has its own, so the two sides can differ. */
export const subKey = (id, right) => `overwatch:${id === "thesis" ? "thesis" : "library"}:toolview${right ? ":right" : ""}`;

/** Which side a page opens on. With no side asked for, it opens where that tab already is, or else on the left. */
export const opensRight = (id, side, { tab, splitTab, wide }) => wide && (side === "right" || (!side && splitTab === id && tab !== id));

// What a desk lead calls each page inside the Lab and the Library.
const SUB_VIEWS = {
  thesis: { synthesis: "lab-thesis", algo: "lab-algo", bots: "lab-bots" },
  archives: { journal: "library-journal", archive: "library-theses", scoreboard: "library-scoreboard" },
};
/** The page on one side, by the name a desk lead opens it with. */
export const viewOn = (store, id, right) => {
  const views = SUB_VIEWS[id];
  if (!views) return id;
  let sub;
  try { sub = JSON.parse(store.getItem(subKey(id, right))); } catch { /* unreadable: the first page */ }
  return views[sub] || Object.values(views)[0];
};
/** The other way round: the tab a lead's page is on, and which page inside it. Null when it isn't a tab. */
export const placeOf = (view) => {
  for (const [id, views] of Object.entries(SUB_VIEWS)) {
    const sub = Object.keys(views).find((k) => views[k] === view);
    if (sub) return { id, sub };
  }
  return TAB_IDS.includes(view) ? { id: view } : null;
};

/**
 * Once per computer: put the Lab's Bots page on the right. News there was the previous default, so it
 * gives way too; split view turned off, or any other page someone picked, stays.
 */
export const startLayout = (store, width) => {
  if (width < SPLIT_MIN || store.getItem("overwatch:start") === "bots") return;
  store.setItem("overwatch:start", "bots");
  const saved = store.getItem(SPLIT_KEY);
  if (saved && saved !== "news") return;
  store.setItem(SPLIT_KEY, "thesis");
  store.setItem(subKey("thesis", true), '"bots"');
  if (store.getItem("overwatch:tab") === "thesis") store.setItem("overwatch:tab", "pulse");
};

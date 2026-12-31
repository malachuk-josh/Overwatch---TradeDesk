/**
 * Which tabs show, and what this device remembers. Today is the phone's home screen only; a computer
 * opens in split view until its owner turns that off.
 */
export const PHONE_MAX = 760;
export const TAB_IDS = ["today", "pulse", "news", "calendar", "thesis", "archives"];
const SPLIT_KEY = "overwatch:split";

export const tabsFor = (phone) => (phone ? TAB_IDS : TAB_IDS.filter((id) => id !== "today"));

/** The tab to put on screen for the one that's stored: a computer has no Today, so it shows Market Pulse. */
export const shownTab = (tab, splitTab, phone) => (phone || tab !== "today" ? tab : splitTab === "pulse" ? "news" : "pulse");

/** The right-hand pane: null when its owner turned split view off, News (beside anything else) when they never chose. */
export const savedSplit = (store, tab = "") => {
  const saved = store.getItem(SPLIT_KEY);
  if (saved === "off") return null;
  return tabsFor(false).includes(saved) ? saved : tab === "news" ? "pulse" : "news";
};
export const saveSplit = (store, splitTab) => store.setItem(SPLIT_KEY, splitTab || "off");

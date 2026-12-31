/** The desk's themes. A theme's id is also the class its colours hang on in styles.css (dark has no class). */
export const THEMES = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "graphite", label: "Graphite" },
];
export const DEFAULT_THEME = "graphite";
const KEY = "overwatch:theme";
// Before Graphite the choice was a yes/no; still read, so nobody's saved theme is lost.
const OLD_KEY = "overwatch:light";

export const isTheme = (id) => THEMES.some((t) => t.id === id);
export const themeClass = (id) => (isTheme(id) && id !== "dark" ? ` ${id}` : "");

/** This device's saved theme. "" on a first visit. */
export const savedTheme = (store) => {
  const now = store.getItem(KEY);
  if (isTheme(now)) return now;
  const old = store.getItem(OLD_KEY);
  return old === null ? "" : old === "1" ? "light" : "dark";
};
export const saveTheme = (store, id) => store.setItem(KEY, id);

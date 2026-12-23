// Nav badges count what is new since you last opened a tab, and opening the tab clears them.
// Each tab remembers the item keys it has shown (newest first, capped).

const KEEP = 400;

/** Keys not yet shown. Nothing counts as new until the tab has a remembered list. */
export const unseenKeys = (keys, seen) => (Array.isArray(seen) ? keys.filter((key) => !seen.includes(key)) : []);

/** The remembered list after showing `keys`. */
export const withSeen = (keys, seen) => [...new Set([...keys, ...(Array.isArray(seen) ? seen : [])])].slice(0, KEEP);

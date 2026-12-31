// The public letter list is cached for up to a couple of minutes, so a refresh right after a delete can
// return the letter again. Remember what this device just deleted and leave it out until that copy is gone.
const KEY = "overwatch:journal:deleted";
const KEEP_MS = 10 * 60_000;

const read = (now) => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
    return Object.fromEntries(Object.entries(saved || {}).filter(([, at]) => now - at < KEEP_MS));
  } catch { return {}; }
};

export function rememberDeleted(id, now = Date.now()) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(now), [id]: now })); } catch { /* private mode */ }
}

export function withoutDeleted(letters, now = Date.now()) {
  const gone = read(now);
  return letters.filter((x) => !(x?.id in gone));
}

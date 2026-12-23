// A thesis takes the desk up to about two minutes, and phones suspend or reload a page that is left
// in the meantime. The server saves the finished thesis to the account; these helpers find it again.

const RUN_KEY = "overwatch:thesis:run";
// The desk stops at 130 seconds, plus time to store the result.
export const RUN_LIMIT_MS = 150_000;

/** Note the run in progress on this device, or clear the note with null. */
export function rememberThesisRun(id) {
  try {
    if (id) window.localStorage.setItem(RUN_KEY, JSON.stringify({ id, at: Date.now() }));
    else window.localStorage.removeItem(RUN_KEY);
  } catch { /* storage blocked */ }
}

/** The run a reload cut off as { id, at }, if there was one. The day's limit only drops forgotten notes. */
export function interruptedThesisRun() {
  try {
    const run = JSON.parse(window.localStorage.getItem(RUN_KEY));
    return run?.id && Date.now() - run.at < 24 * 60 * 60 * 1000 ? run : null;
  } catch {
    return null;
  }
}

/**
 * Check the library until the run shows up. Resolves to its entry, or null once the desk's limit has
 * passed since it started. A page coming back late still gets a few tries while it reconnects.
 */
export async function waitForThesisRun(load, { id, at }, { limitMs = RUN_LIMIT_MS, everyMs = 5000 } = {}) {
  const deadline = Math.max(at + limitMs, Date.now() + 2 * everyMs);
  for (;;) {
    try {
      const result = await load();
      const entry = Array.isArray(result?.data) && result.data.find((item) => item?._id === id);
      if (entry) return entry;
    } catch { /* still reconnecting */ }
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => { setTimeout(resolve, everyMs); });
  }
}

/** A library just read from the cloud, plus the theses this page hasn't managed to save yet. */
export function keepUnsaved(library, unsaved) {
  const missing = unsaved.filter((entry) => !library.some((item) => item?._id === entry._id));
  return missing.length ? [...missing, ...library] : library;
}

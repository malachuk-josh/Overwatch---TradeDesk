// Finished theses the account's library hasn't confirmed yet. The desk op writes one here before it
// answers, so a closed tab, a suspended phone or a save conflict can't lose it. The library read
// (/api/user/archive GET) adds unconfirmed runs, and a library save that contains them clears them.
import { redisCmd } from "./_userStore.js";

const key = (uid) => `user:${uid}:thesis-runs`;
const KEEP_SECONDS = 30 * 24 * 60 * 60;

export const validRunId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(id);

/** The library entry for a finished thesis: the result plus the inputs the app recorded for it. */
export const thesisRunEntry = (id, details, data) => ({
  ...data,
  ...details,
  timestamp: data.timestamp || details.timestamp || "",
  timingNote: data.timingNote || details.timingNote || "",
  _id: id,
  _type: "thesis",
});

export async function saveThesisRun(uid, entry) {
  const script = "redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); redis.call('EXPIRE',KEYS[1],ARGV[3]); return 1";
  await redisCmd(["EVAL", script, "1", key(uid), entry._id, JSON.stringify(entry), String(KEEP_SECONDS)]);
}

export async function loadThesisRuns(uid) {
  const values = await redisCmd(["HVALS", key(uid)]);
  return (Array.isArray(values) ? values : []).flatMap((raw) => {
    try {
      const entry = JSON.parse(raw);
      return validRunId(entry?._id) ? [entry] : [];
    } catch {
      return [];
    }
  });
}

export async function clearThesisRuns(uid, archive) {
  const ids = archive.map((entry) => entry?._id).filter(validRunId);
  if (ids.length) await redisCmd(["HDEL", key(uid), ...ids]);
}

/** Add the runs the library is missing, each in its place by time (newest first). */
export function mergeThesisRuns(archive, runs) {
  const merged = [...archive];
  const known = new Set(archive.map((entry) => entry?._id));
  for (const run of runs) {
    if (known.has(run._id)) continue;
    const at = merged.findIndex((entry) => Number(entry?._ts || 0) < Number(run._ts || 0));
    merged.splice(at < 0 ? merged.length : at, 0, run);
  }
  return merged;
}

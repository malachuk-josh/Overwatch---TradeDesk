// Price alerts the bots set in the owner's account. Each bot has at most two standing: setting new ones
// replaces its old ones, so levels never pile up or go stale. The app copies this list to every device
// the owner is signed in on, and removing one there removes it here.
import { redisCmd } from "./_userStore.js";

const KEY = "overwatch:paper:alerts";
export const MAX_PER_BOT = 2;

/** Keep only alerts worth paging someone about: a known symbol, and a level near but not at the price. */
export function checkAlerts(raw, prices) {
  const out = [];
  for (const a of Array.isArray(raw) ? raw : []) {
    const symbol = String(a?.symbol || "").trim().toUpperCase();
    const level = Math.round(Number(a?.level) * 100) / 100;
    const price = Number(prices[symbol]);
    if (!(price > 0) || !(level > 0)) continue;
    const away = Math.abs(level / price - 1);
    if (away < 0.0005 || away > 0.1) continue; // already there, or the wrong instrument's units
    if (out.some((x) => x.symbol === symbol && x.level === level)) continue;
    out.push({ symbol, level, dir: level > price ? "above" : "below", label: String(a.note || "").replace(/\s+/g, " ").trim().slice(0, 80) });
    if (out.length === MAX_PER_BOT) break;
  }
  return out;
}

export async function readAlerts() {
  const values = await redisCmd(["HVALS", KEY]);
  return (Array.isArray(values) ? values : []).flatMap((v) => { try { return [JSON.parse(v)]; } catch { return []; } })
    .sort((a, b) => a.armedAt - b.armedAt);
}

export async function removeAlerts(ids) {
  if (ids.length) await redisCmd(["HDEL", KEY, ...ids]);
}

export async function setBotAlerts(bot, alerts, now = Date.now()) {
  const old = (await readAlerts()).filter((a) => a.by === bot).map((a) => a.id);
  await removeAlerts(old);
  for (const [i, a] of alerts.entries()) {
    const id = `bot-${bot}-${now.toString(36)}-${i}`;
    await redisCmd(["HSET", KEY, id, JSON.stringify({ id, by: bot, ...a, armedAt: now })]);
  }
}

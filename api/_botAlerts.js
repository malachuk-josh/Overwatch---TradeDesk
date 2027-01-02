// Price alerts the bots set in the owner's account. Each bot has at most two standing: setting new ones
// replaces its old ones, and they clear when its trade closes or the day ends (see standing). The app copies this list to every device
// the owner is signed in on, and removing one there removes it here.
import { redisCmd } from "./_userStore.js";
import { isOpen } from "./_paperLogic.js";
import { closeMinute } from "../src/marketHours.js";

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

/**
 * The alerts still worth having. A bot's alerts stand while it has a trade on, overnight too. They clear once that
 * trade closes. With no trade, they last until the closing bell of the day they were set.
 */
export function standing(alerts, trades, now = Date.now()) {
  const et = (ms) => new Date(ms).toLocaleString("sv-SE", { timeZone: "America/New_York" });
  const [day, clock] = et(now).split(" ");
  const minute = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  return alerts.filter((a) => {
    const own = trades.filter((t) => t.bot === a.by);
    // The swing trader can hold several trades, and each alert is one trade's stop or target.
    if (a.by === "swing") return own.some((t) => isOpen(t) && t.symbol === a.symbol && [t.stop, t.target].includes(a.level));
    if (own.some(isOpen)) return true;
    if (own.some((t) => t.status === "closed" && (t.exitAt ? Date.parse(t.exitAt) > a.armedAt : t.day === day))) return false;
    return et(a.armedAt).startsWith(day) && minute < closeMinute(day);
  });
}

/** A swing trade's own stop and target. It can be open for days, so these tell the owner when it gets there. */
export const swingAlerts = (t) => [["stop", t.stop, t.side === "long"], ["target", t.target, t.side !== "long"]]
  .map(([what, level, below]) => ({ symbol: t.symbol, level, dir: below ? "below" : "above", label: `${t.symbol} swing trade's ${what}` }));

export async function removeAlerts(ids) {
  if (ids.length) await redisCmd(["HDEL", KEY, ...ids]);
}

/** Add alerts for swing trades that just opened, beside the ones for trades still on, and drop any whose trade has closed. */
export async function addSwingAlerts(opened, trades, now = Date.now()) {
  const old = (await readAlerts()).filter((a) => a.by === "swing");
  const keep = standing(old, trades, now);
  await removeAlerts(old.filter((a) => !keep.includes(a)).map((a) => a.id));
  for (const [i, a] of opened.flatMap(swingAlerts).entries()) {
    const id = `bot-swing-${now.toString(36)}-${i}`;
    await redisCmd(["HSET", KEY, id, JSON.stringify({ id, by: "swing", ...a, armedAt: now })]);
  }
}

export async function setBotAlerts(bot, alerts, now = Date.now()) {
  const old = (await readAlerts()).filter((a) => a.by === bot).map((a) => a.id);
  await removeAlerts(old);
  for (const [i, a] of alerts.entries()) {
    const id = `bot-${bot}-${now.toString(36)}-${i}`;
    await redisCmd(["HSET", KEY, id, JSON.stringify({ id, by: bot, ...a, armedAt: now })]);
  }
}

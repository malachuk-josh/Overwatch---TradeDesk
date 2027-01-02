// Phone and desktop notifications for the paper trading bots (Web Push). Each device the owner turns on
// is one entry in Redis. The signing keys are made once and stay on the server, so there is nothing to set up.
import { createHash } from "node:crypto";
import * as webpush from "web-push";
import { redisCmd } from "./_userStore.js";
import { BOTS } from "./_paperLogic.js";

const KEYS = "overwatch:push:keys";
const DEVICES = "overwatch:paper:push";
const MAX_DEVICES = 10;
const SUBJECT = "https://overwatch-mu.vercel.app";
// The only services a browser hands out addresses for. We post to these addresses, so nothing else is accepted.
const SERVICES = /^(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

async function keys() {
  const saved = await redisCmd(["GET", KEYS]);
  if (saved) return JSON.parse(saved);
  await redisCmd(["SET", KEYS, JSON.stringify(webpush.generateVAPIDKeys()), "NX"]); // if two arrive at once, the first wins
  return JSON.parse(await redisCmd(["GET", KEYS]));
}
export const publicKey = async () => (await keys()).publicKey;

const idOf = (endpoint) => createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 32);

/** A browser's subscription, cut down to what sending needs, or null when it isn't one. */
export function checkSubscription(raw) {
  try {
    const url = new URL(raw.endpoint);
    const { p256dh, auth } = raw.keys;
    if (url.protocol !== "https:" || url.port || !SERVICES.test(url.hostname) || raw.endpoint.length > 1000) return null;
    if (!/^[\w-]{80,100}=*$/.test(p256dh) || !/^[\w-]{20,30}=*$/.test(auth)) return null;
    return { endpoint: url.href, keys: { p256dh, auth } };
  } catch { return null; }
}

const devices = async () => ((await redisCmd(["HVALS", DEVICES])) || []).flatMap((v) => { try { return [JSON.parse(v)]; } catch { return []; } });
export const hasDevice = async (endpoint) => (await devices()).some((d) => idOf(d.endpoint) === idOf(endpoint));
export const removeDevice = (endpoint) => redisCmd(["HDEL", DEVICES, idOf(endpoint)]);

export async function addDevice(sub, now = Date.now()) {
  const known = (await devices()).filter((d) => d.endpoint !== sub.endpoint).sort((a, b) => a.at - b.at);
  for (const old of known.slice(0, Math.max(0, known.length - MAX_DEVICES + 1))) await removeDevice(old.endpoint);
  await redisCmd(["HSET", DEVICES, idOf(sub.endpoint), JSON.stringify({ ...sub, at: now })]);
}

/** Send to every device, or to one. A device that has gone away is forgotten. Returns how many were accepted. */
export async function send(messages, only = null) {
  if (!messages.length) return 0;
  const list = only ? [only] : await devices();
  if (!list.length) return 0;
  const vapidDetails = { subject: SUBJECT, ...(await keys()) };
  let sent = 0;
  await Promise.all(list.flatMap((d) => messages.map(async (m) => {
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: d.keys }, JSON.stringify(m), { vapidDetails, TTL: 6 * 3600, urgency: "high", timeout: 6000 });
      sent += 1;
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) await removeDevice(d.endpoint).catch(() => {});
      else console.error("push failed:", error?.statusCode || error?.name);
    }
  })));
  return sent;
}

/* --------------------------------- what to say --------------------------------- */

const ENDED = { target: "Hit its target", stop: "Hit its stop", floor: "Lost half its value", time: "Sold before the close", desk: "The desk closed it", held: "Held as long as the rules allow", earnings: "Sold before its earnings report" };
const stage = (t) => (t.status === "closed" ? "closed" : ["open", "closing"].includes(t.status) ? "open" : null);
const contract = (t) => `${t.qty} ${t.symbol} ${t.strike} ${t.side === "long" ? "call" : "put"}${t.qty === 1 ? "" : "s"}`;
const usd = (v) => `${v < 0 ? "-" : "+"}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;

/** Trades that opened or closed since they were last announced. Marks them, so each is announced once. */
export function tradeNews(state) {
  const news = [];
  for (const t of state.trades) {
    const now = stage(t);
    if (!now || t.told === now) continue;
    t.told = now;
    if (!state.telling || !BOTS[t.bot]) continue; // the first time through, what's already there is not news
    const name = BOTS[t.bot].name;
    news.push(now === "open"
      ? { title: `${name} bought ${contract(t)}`, body: `At ${t.entry.toFixed(2)}. ${t.symbol} target ${t.target.toFixed(2)}, stop ${t.stop.toFixed(2)}. Paper trade.`, tag: `${t.id}-open` }
      : { title: `${name} closed ${contract(t)}: ${usd(t.pnl)}`, body: `${ENDED[t.how] || "Closed"}. In at ${t.entry.toFixed(2)}, out at ${t.exit.toFixed(2)}. Paper trade.`, tag: `${t.id}-closed` });
  }
  state.telling = true;
  return news;
}

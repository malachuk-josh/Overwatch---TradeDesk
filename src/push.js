// This device's side of the bots' notifications: is it on, turn it on, turn it off.
import { callPaper } from "./bots.jsx";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const subscription = async () => (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) || null;
const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Why this device can't have notifications, in words for the owner, or null when it can. */
export function pushProblem() {
  if (!supported()) return /iPhone|iPad/.test(navigator.userAgent) ? "On iPhone, notifications only work from the Home Screen app. Tap Share, then Add to Home Screen, and open Overwatch from there." : "This browser doesn't support notifications.";
  if (Notification.permission === "denied") return "Notifications are blocked for Overwatch. Allow them in this device's settings, then come back.";
  return null;
}

/** On only when the browser and the server both know this device. */
export async function pushIsOn(getToken) {
  if (pushProblem() || Notification.permission !== "granted") return false;
  const sub = await subscription();
  return sub ? (await callPaper("push-status", getToken, { endpoint: sub.endpoint })).on : false;
}

export async function turnPushOn(getToken) {
  // First, while the tap still counts: iPhones refuse to ask later than that.
  if ((await Notification.requestPermission()) !== "granted") throw new Error(pushProblem() || "Notifications weren't allowed.");
  const { key } = await callPaper("push-status", getToken);
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  try { await callPaper("push-on", getToken, { subscription: sub.toJSON() }); }
  catch (error) { await sub.unsubscribe().catch(() => {}); throw error; }
}

export async function turnPushOff(getToken) {
  const sub = await subscription();
  if (!sub) return;
  await callPaper("push-off", getToken, { endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => {});
}

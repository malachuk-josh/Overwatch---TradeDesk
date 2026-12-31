// Checks that Deepgram accepts a live listening connection with this account's key. A browser is
// never told why a WebSocket was refused, so the server opens the same one and reads the answer.

import { request } from "node:https";

/** A 60-second token for the browser, or why Deepgram wouldn't give one. */
export async function grantToken(key) {
  const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl_seconds: 60 }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const body = await res?.json?.().catch(() => null);
  return { token: (res?.ok && body?.access_token) || "", status: res?.status || 0, reason: String(body?.err_msg || "").slice(0, 200) };
}

/** Open the browser's connection (see DeepgramListener) and report the HTTP answer. 101 means it works. */
export function tryListen(token, keyterms, { open = request, ms = 2500 } = {}) {
  const q = new URLSearchParams({
    model: "nova-3", language: "en", smart_format: "true", interim_results: "true", endpointing: "1000",
    utterance_end_ms: "1700", vad_events: "true", encoding: "linear16", sample_rate: "48000", channels: "1",
  });
  for (const k of keyterms) q.append("keyterm", k);
  return new Promise((resolve) => {
    const done = (status, reason = "") => {
      clearTimeout(timer);
      resolve({ status, reason: String(reason).slice(0, 200) });
      req.destroy();
    };
    const timer = setTimeout(() => done(0, "timed out"), ms);
    const req = open(`https://api.deepgram.com/v1/listen?${q}`, {
      headers: {
        Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": Buffer.from("overwatch-check!").toString("base64"), "Sec-WebSocket-Protocol": `bearer, ${token}`,
      },
    });
    req.on("upgrade", (res) => done(res.statusCode));
    req.on("response", (res) => done(res.statusCode, res.headers["dg-error"]));
    req.on("error", (e) => done(0, e.code || "network error"));
    req.end();
  });
}

let last = { at: 0, ok: true };
/** Whether listening works, checked at most every ten minutes. Only a clear refusal counts as no. */
export async function listeningWorks(key, keyterms, options) {
  if (!key) return false;
  if (Date.now() - last.at < 600_000) return last.ok;
  const grant = await grantToken(key);
  const r = grant.token ? await tryListen(grant.token, keyterms, options) : grant;
  const ok = !(r.status >= 400 && r.status < 500 && r.status !== 429);
  console.log(`[voice] deepgram check ${grant.token ? "connection" : "token"} status=${r.status} ${r.reason}`);
  last = { at: Date.now(), ok };
  return ok;
}

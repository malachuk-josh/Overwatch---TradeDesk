// The arithmetic behind the Today screen, the bias strip, the voice briefing and the track-record
// card. Pure functions over desk data (no React, no storage), so tests/home-logic.test.js can pin
// down the claims the screens make.

import { marketSession } from "./marketHours.js";

const isNum = (v) => v !== null && v !== "" && Number.isFinite(Number(v));
const isThesis = (e) => Boolean(e) && (!e._type || e._type === "thesis") && !e._sample;

/** Today's date (YYYY-MM-DD) and minutes past midnight, both in New York. */
export function etClock(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { key: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

export const lean = (bias) => (/bull/i.test(bias || "") ? "bullish" : /bear/i.test(bias || "") ? "bearish" : "neutral");

/**
 * The desk's current call: the newest real thesis and whether it was made today. An older call is
 * still worth showing, but never as today's.
 */
export function currentCall(live, archive = [], now = new Date()) {
  const t = isThesis(live) && live.headline ? live : archive.find((e) => isThesis(e) && e.headline);
  if (!t) return null;
  const key = t._dateKey || (isNum(t._ts) ? etClock(new Date(Number(t._ts))).key : "");
  return { thesis: t, lean: lean(t.bias), today: Boolean(key) && key === etClock(now).key };
}

const eventMinutes = (time) => {
  const m = String(time || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  return (Number(m[1]) % 12 + (/pm/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2]);
};

/** The soonest event still ahead that has a real clock time, with minutes to go. */
export function nextTimedEvent(events = [], now = new Date()) {
  const at = etClock(now);
  const day = (k) => Date.parse(`${k}T00:00:00Z`) / 60000;
  return events
    .map((e) => {
      const key = String(e?.date || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      const mins = eventMinutes(e?.time);
      return key && mins !== null && e.actual == null ? { event: e, inMinutes: day(key) + mins - day(at.key) - at.minutes } : null;
    })
    .filter((x) => x && x.inMinutes >= 0)
    .sort((a, b) => a.inMinutes - b.inMinutes)[0] || null;
}

export function countdown(mins) {
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
}

/**
 * Levels for the Today screen: the thesis's own when they parse to prices in the instrument's scale,
 * otherwise the nearest pivot map levels. `parse` is App's parseLevelNear. `pick` is an instrument the
 * trader chose instead of the call's ({ symbol, levels }): its own pivots, unless the call is on it.
 */
export function todayLevels(thesis, tickers = [], points = null, parse = () => null, pick = null) {
  const spotOf = (s) => Number(tickers.find((x) => x.symbol === s && !x._stale)?.price);
  if (thesis && (!pick || pick.symbol === (thesis.instrument || "SPX"))) {
    const symbol = thesis.instrument || "SPX";
    const spot = spotOf(symbol);
    if (spot > 0) {
      const rows = [["Upside", "upside"], ["Action", "action"], ["Downside", "downside"]]
        .map(([label, k]) => ({ label, level: parse(thesis.levels?.[k], spot) }))
        .filter((r) => isNum(r.level) && Number(r.level) > 0);
      if (rows.length) return { symbol, spot, source: "thesis", rows };
    }
  }
  const symbol = pick?.symbol || "SPX";
  const lv = points?.[symbol.toLowerCase()] || pick?.levels;
  const spot = spotOf(symbol) || Number(lv?.spot);
  const rows = [["Resistance", lv?.resistances?.[0]], ["Pivot", lv?.pivot], ["Support", lv?.supports?.[0]]]
    .filter(([, v]) => isNum(v) && Number(v) > 0).map(([label, level]) => ({ label, level: Number(level) }));
  return rows.length && spot > 0 ? { symbol, spot, source: "pivots", rows } : null;
}

const px = (v) => Number(v).toLocaleString("en-US", { maximumFractionDigits: Number(v) >= 1000 ? 0 : 2 });
const sentence = (s, max = 260) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const cut = t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}…` : t;
  return /[.!?…]$/.test(cut) ? cut : `${cut}.`;
};

/** Jack's spoken morning briefing, built only from what's on the desk. Empty sections are left out. */
export function buildBriefing({ call, levels, next, events = [], tickers = [], headline = "", leadName = "Jack", now = new Date() }) {
  const { label, holiday } = marketSession(now), open = label === "MARKET OPEN";
  const sections = [];
  const add = (id, title, lines) => {
    const said = lines.map((l) => sentence(l)).filter(Boolean);
    if (said.length) sections.push({ id, title, lines: said });
  };
  const t = call?.thesis;
  const chg = (s) => {
    const x = tickers.find((k) => k.symbol === s && !k._stale);
    return x && isNum(x.changePct) ? `${s} ${open ? "is" : "closed"} ${Number(x.changePct) >= 0 ? "up" : "down"} ${Math.abs(Number(x.changePct)).toFixed(1)} percent` : "";
  };
  const moves = ["SPX", "NDX"].map(chg).filter(Boolean).join(", and ");
  const shut = open || !moves ? "" : holiday ? `Markets are closed today for ${holiday}. Last session, ` : "Stocks aren't open right now. Last session, ";
  add("call", "The call", [
    t ? `${call.today ? "Today's call" : "There's no new call today. The last one"} is ${call.lean} on ${t.instrument || "SPX"}${leadName !== "Jack" ? `, from ${leadName}` : ""}` : "No call on the books yet, so this is just the tape",
    t?.headline, shut + moves,
  ]);
  if (levels) {
    add("levels", "The levels that matter", [
      `${levels.symbol} ${open ? "is trading" : "last traded"} at ${px(levels.spot)}`,
      ...levels.rows.map((r) => `${r.label} is ${px(r.level)}, ${px(Math.abs(r.level - levels.spot))} points ${r.level >= levels.spot ? "above" : "below"} here`),
    ]);
  }
  add("calendar", "What's on the calendar", [
    next ? `Next up is ${next.event.event}, in ${countdown(next.inMinutes).replace(/(\d+)d/, "$1 days").replace(/(\d+)h/, "$1 hours").replace(/(\d+)m/, "$1 minutes").replace(/\b1 (day|hour|minute)s/g, "1 $1")}` : "Nothing left on the calendar with a clock on it",
    events.filter((e) => e.importance === "high" && e !== next?.event && e.actual == null).slice(0, 2).map((e) => e.event).join(", and ").replace(/^(.+)$/, "Also watch $1"),
    headline ? `On the wire: ${headline}` : "",
  ]);
  add("change", "What would change the call", [t?.invalidation, t?.standAside]);
  const words = sections.flatMap((s) => s.lines).join(" ").split(/\s+/).length;
  return { sections, minutes: Math.max(1, Math.round(words / 155)) };
}

/** Graded calls, newest first, scored. Flat days count in the strip but not in the hit rate. */
export function trackRecord(archive = [], limit = 30) {
  const calls = archive.filter((e) => isThesis(e) && ["hit", "miss", "flat"].includes(e._outcome?.result)).slice(0, limit);
  const score = (list) => {
    const hit = list.filter((c) => c._outcome.result === "hit").length;
    const miss = list.filter((c) => c._outcome.result === "miss").length;
    return { hit, miss, flat: list.length - hit - miss, rate: hit + miss ? Math.round((hit / (hit + miss)) * 100) : null };
  };
  const decided = calls.filter((c) => c._outcome.result !== "flat").map((c) => c._outcome.result);
  let streak = 0;
  while (streak < decided.length && decided[streak] === decided[0]) streak++;
  const moves = calls
    .filter((c) => isNum(c._outcome.changePct) && lean(c.bias) !== "neutral")
    .map((c) => ({ move: lean(c.bias) === "bullish" ? Number(c._outcome.changePct) : -Number(c._outcome.changePct), instrument: c.instrument || "SPX" }))
    .sort((a, b) => b.move - a.move);
  const leads = [...new Set(calls.map((c) => c._persona || "jack"))]
    .map((id) => ({ id, ...score(calls.filter((c) => (c._persona || "jack") === id)) }))
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1) || b.hit - a.hit);
  return {
    total: calls.length, ...score(calls),
    streak: decided.length ? { n: streak, result: decided[0] } : null,
    best: moves[0] || null, worst: moves.length > 1 ? moves[moves.length - 1] : null,
    results: calls.map((c) => c._outcome.result).reverse(), leads,
  };
}

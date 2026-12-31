// The Today screen and the pieces that go with it: the bias strip, the desk leads' marks, price tick
// flashes, the tap-a-level sheet, Jack's voice briefing and the shareable track record.
// What each one says is computed in homeLogic.js.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Bell from "lucide-react/dist/esm/icons/bell.mjs";
import Mic from "lucide-react/dist/esm/icons/mic.mjs";
import NotebookPen from "lucide-react/dist/esm/icons/notebook-pen.mjs";
import Play from "lucide-react/dist/esm/icons/play.mjs";
import Square from "lucide-react/dist/esm/icons/square.mjs";
import Share2 from "lucide-react/dist/esm/icons/share-2.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import ChevronUp from "lucide-react/dist/esm/icons/chevron-up.mjs";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down.mjs";
import { PERSONAS } from "./personas.js";
import { BrowserSpeaker, CloudSpeaker } from "./voice/speakers.js";
import { talkStore, useTalkState } from "./voice/talkStore.js";
import { buildBriefing, countdown, etClock, nextTimedEvent, todayLevels, trackRecord } from "./homeLogic.js";
import { themeClass } from "./theme.js";

const num = (v, d = 2) => (Number.isFinite(Number(v)) ? Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
const signed = (v, d = 2, s = "") => `${Number(v) >= 0 ? "+" : "−"}${num(Math.abs(Number(v)), d)}${s}`;

/** A desk lead's mark: their initials on their colour, the same everywhere their work appears. */
export const LeadMark = ({ id, size = 24 }) => {
  const p = PERSONAS[id] || PERSONAS.jack;
  return <span className="lead-mark" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: p.color }}>{p.mark}</span>;
};

/** A price that tints green or red for a moment when it moves. The sign next to it carries the direction. */
export const TickPrice = ({ value, children, className = "" }) => {
  const v = Number(value);
  const last = useRef(v);
  const [tick, setTick] = useState({ n: 0, dir: "" });
  useEffect(() => {
    if (Number.isFinite(v) && Number.isFinite(last.current) && v !== last.current) {
      const dir = v > last.current ? "up" : "down";
      setTick((t) => ({ n: t.n + 1, dir }));
    }
    last.current = v;
  }, [v]);
  return <span key={tick.n} className={`tick ${tick.dir ? `tick-${tick.dir}` : ""} ${className}`}>{children}</span>;
};

/* ---------------- bias strip ---------------- */

export const BiasStrip = ({ call, onOpen, onBuild = null }) => {
  const id = call?.thesis?._id || "";
  const first = useRef(id);
  if (!call) {
    return onBuild ? (
      <button type="button" className="bias-strip" data-lean="none" onClick={onBuild}>
        <b>NO CALL YET</b><span className="bias-strip-line">Build a thesis to set the desk's lean</span><span className="bias-strip-go">Build</span>
      </button>
    ) : null;
  }
  const t = call.thesis;
  return (
    // Remounted per thesis so the colour sweeps across once when a new call lands, but not on load.
    <button type="button" key={id} className={`bias-strip${id !== first.current ? " is-new" : ""}`} data-lean={call.today ? call.lean : "none"} onClick={onOpen} title="Open the thesis">
      <b>{call.today ? "TODAY" : `LAST CALL${t._date ? ` · ${t._date}` : ""}`}: {call.lean.toUpperCase()}</b>
      <span className="bias-strip-line">{t.instrument || "SPX"} · {t.headline}</span>
      <span className="bias-strip-go">Open</span>
    </button>
  );
};

/* ---------------- tap a level ---------------- */

const LevelContext = createContext(null);
export const LevelProvider = LevelContext.Provider;
/** Returns open({ symbol, level, label }), or null where levels aren't tappable. */
export const useLevelSheet = () => useContext(LevelContext);

export const LevelSheet = ({ target, onClose, price, onArm, onPin, theme }) => {
  const firstRef = useRef(null);
  useEffect(() => {
    if (!target) return undefined;
    const back = document.activeElement;
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    firstRef.current?.focus();
    return () => { document.removeEventListener("keydown", onKey); back?.focus?.(); };
  }, [target, onClose]);
  if (!target || typeof document === "undefined") return null;
  const { symbol, level, label } = target;
  const spot = Number(price);
  const live = Number.isFinite(spot) && spot > 0;
  const lv = num(level);
  const act = (fn) => () => { onClose(); fn(); };
  return createPortal(
    <div className={`sheet-wrap${themeClass(theme)}`} onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`${symbol} ${label} ${lv}`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{symbol} {label.toLowerCase()} · {lv}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {live && <div className="sheet-sub">{num(Math.abs(level - spot))} {level >= spot ? "above" : "below"} the last price, {num(spot)}</div>}
        <button type="button" ref={firstRef} className="sheet-act is-main" onClick={act(() => onArm({ symbol, level, label: label.toLowerCase() }))}>
          <Bell size={18} /> Alert me if {symbol} {live ? (level >= spot ? "rises" : "drops") : "gets"} to {lv}
        </button>
        <button type="button" className="sheet-act" onClick={act(() => onPin(`${symbol} ${label.toLowerCase()} ${lv}`))}><NotebookPen size={18} /> Pin to desk notes</button>
        <button type="button" className="sheet-act" onClick={act(() => talkStore.ask(`What's your read on the ${symbol} ${label.toLowerCase()} level at ${lv}?`))}><Mic size={18} /> Ask Jack about this level</button>
      </div>
    </div>,
    document.body,
  );
};

/* ---------------- Jack's briefing ---------------- */

const HEARD_KEY = "overwatch:briefing:heard";

// One speaker for the briefing, made (and its audio unlocked) inside the tap that opens it: the only
// moment phones allow audio to be switched on.
let voice = null;
export function primeBriefing(getToken) {
  const cloud = talkStore.get().cloudVoice;
  if (!voice || voice.cloud !== cloud) voice = { cloud, s: cloud ? new CloudSpeaker({ lead: "jack", getToken }) : new BrowserSpeaker({ lead: "jack" }) };
  talkStore.hush();
  voice.s.unlock();
  return voice.s;
}

export const BriefingPlayer = ({ open, onClose, briefing, getToken, theme }) => {
  const talk = useTalkState();
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [line, setLine] = useState("");
  const [script, setScript] = useState(null);
  // Each start of a section gets a number, so a stopped section's late "finished" can't advance us.
  const run = useRef(0);

  const stop = () => {
    run.current += 1;
    voice?.s.stop();
    setPlaying(false);
  };

  const play = (i, sections) => {
    run.current += 1;
    const mine = run.current;
    const s = primeBriefing(getToken);
    s.stop();
    setAt(i);
    setError("");
    setPlaying(true);
    let failed = false;
    s.opts = {
      lead: "jack",
      getToken,
      onStart: () => { if (mine === run.current) setLine(s.lastHeard || ""); },
      onIdle: () => {
        if (mine !== run.current || failed) return;
        if (i + 1 < sections.length) play(i + 1, sections);
        else {
          setPlaying(false);
          try { localStorage.setItem(HEARD_KEY, etClock().key); } catch { /* storage blocked */ }
        }
      },
      onError: (m) => {
        if (mine !== run.current) return;
        failed = true;
        setError(m || "Jack's voice didn't load. The briefing is written out below.");
        stop();
      },
    };
    sections[i].lines.forEach((l) => s.speak(l));
  };

  // Opening it is the request to hear it, so it begins right away (primeBriefing ran in the tap). The
  // script is taken once: a price refresh mid-briefing shouldn't rewrite what he's saying.
  const opened = useRef(false);
  useEffect(() => {
    if (open && !opened.current) {
      opened.current = true;
      setScript(briefing);
      setLine("");
      play(0, briefing.sections);
    } else if (!open && opened.current) {
      opened.current = false;
      stop();
    }
  });
  useEffect(() => () => voice?.s.stop(), []);
  // Starting a conversation ends the briefing: two voices at once is no use to anyone.
  useEffect(() => { if (open && talk.status !== "idle") stop(); }, [open, talk.status]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !script || typeof document === "undefined") return null;
  const { sections } = script;
  return createPortal(
    <div className={`sheet-wrap${themeClass(theme)}`} onClick={onClose}>
      <div className="sheet brief-sheet" role="dialog" aria-modal="true" aria-label="Jack's briefing" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <LeadMark id="jack" size={40} />
          <div><h2>Jack's briefing</h2><div className="sheet-sub">About {script.minutes} minute{script.minutes === 1 ? "" : "s"} · {talk.cloudVoice ? "Jack's voice" : "device voice"}</div></div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close the briefing"><X size={16} /></button>
        </div>
        <div className="brief-ctl">
          <button type="button" className="btn" disabled={at === 0} onClick={() => play(at - 1, sections)} aria-label="Previous section"><ChevronUp size={18} /></button>
          <button type="button" className="brief-play" onClick={() => (playing ? stop() : play(at, sections))} aria-label={playing ? "Stop" : "Play this section"}>{playing ? <Square size={20} /> : <Play size={22} />}</button>
          <button type="button" className="btn" disabled={at >= sections.length - 1} onClick={() => play(at + 1, sections)} aria-label="Next section"><ChevronDown size={18} /></button>
        </div>
        {error && <div className="talk-error" role="status">{error}</div>}
        <ol className="brief-list">
          {sections.map((s, i) => (
            <li key={s.id} className={i === at ? "on" : ""}>
              <button type="button" aria-current={i === at ? "step" : undefined} onClick={() => play(i, sections)}>{s.title}<span>{i === at && playing ? "now" : i < at ? "played" : ""}</span></button>
              {i === at && <p>{s.lines.map((l, k) => <span key={k} className={playing && l === line ? "now" : ""}>{l} </span>)}</p>}
            </li>
          ))}
        </ol>
        <button type="button" className="sheet-act" onClick={() => { onClose(); talkStore.mic(); }}><Mic size={18} /> Ask Jack a follow-up</button>
      </div>
    </div>,
    document.body,
  );
};

/* ---------------- Today ---------------- */

const LEVELS_KEY = "overwatch:today:levels";
const LEVEL_CHIPS = ["SPX", "SPY", "QQQ", "IWM", "ES", "NQ"];

/** Which instrument's levels to show: the call's by default ("" = follow the call), or one you pick. */
const useLevelPick = (thesis, points, fetchLevels, syncedAt, onPick) => {
  const [pick, setPick] = useState(() => { try { return localStorage.getItem(LEVELS_KEY) || ""; } catch { return ""; } });
  const [got, setGot] = useState(null);
  const inPoints = Boolean(points?.[pick.toLowerCase()]);
  const isCall = pick === thesis?.instrument;
  useEffect(() => {
    if (!pick || inPoints) return undefined;
    let dead = false;
    fetchLevels(pick).then((levels) => { if (!dead) setGot({ symbol: pick, levels }); });
    return () => { dead = true; };
  }, [pick, inPoints, fetchLevels, syncedAt]);
  const choose = (s) => {
    setPick(s);
    // The Thesis Lab follows the instrument you're looking at ("The call" means the call's own).
    onPick?.(s || thesis?.instrument || "");
    try { localStorage.setItem(LEVELS_KEY, s); } catch { /* storage blocked: lasts this visit */ }
  };
  const levels = got?.symbol === pick ? got.levels : null;
  return { pick, choose, loading: Boolean(pick) && !inPoints && !isCall && got?.symbol !== pick, target: pick ? { symbol: pick, levels } : null };
};

export const TodayTab = ({ call, leadId, leadName, market, points, news, events, parseLevel, alerts, session, fetchLevels, onGo, onOpenThesis, onBuild, onRefresh, onAlerts, onBriefing, onPickInstrument = null, hot = null, baskets = [] }) => {
  const openLevel = useLevelSheet();
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow((n) => n + 1), 30000); // the countdown
    return () => clearInterval(id);
  }, []);
  const tickers = market.data?.tickers || [];
  const lp = useLevelPick(call?.thesis, points, fetchLevels, market.at?.ts, onPickInstrument);
  const levels = todayLevels(call?.thesis, tickers, points, parseLevel, lp.target);
  // After the index chips come today's five most-traded stocks; everything else is under More.
  const hotNames = (hot || []).map((h) => h.symbol);
  const chips = [...new Set([...LEVEL_CHIPS.filter((s) => s === lp.pick || tickers.some((t) => t.symbol === s)), ...hotNames.slice(0, 5)])];
  const listed = new Set(chips);
  const fresh = (symbols) => symbols.filter((s) => !listed.has(s) && listed.add(s));
  const more = [
    { label: "Hot today", symbols: fresh(hotNames) },
    { label: "On your board", symbols: fresh(tickers.map((t) => t.symbol)) },
    ...baskets.map((b) => ({ label: b.label, symbols: fresh(b.symbols) })),
  ].filter((g) => g.symbols.length);
  const fromMore = Boolean(lp.pick) && !chips.includes(lp.pick);
  const next = nextTimedEvent(events);
  const hits = alerts.filter((a) => a.triggered).sort((a, b) => (b.triggeredAt || 0) - (a.triggeredAt || 0));
  const story = news?.headlines?.[0];
  const reach = levels ? Math.max(...levels.rows.map((r) => Math.abs(r.level - levels.spot)), 0.01) : 1;
  const quality = market.data?._meta?.quality;
  let heard = false;
  try { heard = localStorage.getItem(HEARD_KEY) === etClock().key; } catch { /* storage blocked */ }

  return (
    <div className="today">
      <div className="today-head">
        <h1>Today</h1>
        <span>{new Date().toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" })} · {session}{quality && quality !== "live" ? ` · ${quality} data` : ""}</span>
      </div>

      <section className="today-call" data-lean={call?.today ? call.lean : "none"} aria-label="The call">
        {call ? (
          <>
            <div className="today-k"><b>{call.today ? "THE CALL" : "LAST CALL"} · {call.lean.toUpperCase()}</b><span className="today-by"><LeadMark id={leadId} size={20} /> {leadName} · {call.today ? call.thesis._time || "today" : call.thesis._date || "earlier"}</span></div>
            <h2>{call.thesis.headline}</h2>
            {call.thesis.levels?.action && <p>{call.thesis.levels.action}</p>}
            <div className="today-row">
              <button type="button" className="btn" onClick={onOpenThesis}>Read the full thesis</button>
              {!call.today && onBuild && <button type="button" className="btn btn-brass" onClick={onBuild}>Build today's call</button>}
            </div>
          </>
        ) : (
          <>
            <div className="today-k"><b>NO CALL YET</b></div>
            <h2>The desk hasn't taken a side</h2>
            <p>{onBuild ? "Build a thesis and the call, its levels and what would change it land here." : "Sign in to build a thesis. The call, its levels and what would change it land here."}</p>
            {onBuild && <div className="today-row"><button type="button" className="btn btn-brass" onClick={onBuild}>Build today's call</button></div>}
          </>
        )}
      </section>

      <section className="card today-levels" aria-label="Levels that matter">
        <div className="today-k"><b>LEVELS THAT MATTER</b>{levels && <span>{levels.symbol} <TickPrice value={levels.spot}>{num(levels.spot)}</TickPrice></span>}</div>
        <div className="lvl-pick" role="group" aria-label="Instrument">
          <button type="button" aria-pressed={!lp.pick} onClick={() => lp.choose("")}>{call ? "The call" : "Default"}</button>
          {chips.map((s) => <button type="button" key={s} aria-pressed={lp.pick === s} title={hotNames.includes(s) ? "One of today's most-traded stocks" : undefined} onClick={() => lp.choose(s)}>{s}</button>)}
          {more.length > 0 && (
            <select aria-label="Another instrument" className={fromMore ? "on" : ""} value={fromMore ? lp.pick : ""} onChange={(e) => lp.choose(e.target.value)}>
              <option value="" disabled>More</option>
              {fromMore && !listed.has(lp.pick) && <option value={lp.pick}>{lp.pick}</option>}
              {more.map((g) => <optgroup key={g.label} label={g.label}>{g.symbols.map((s) => <option key={s} value={s}>{s}</option>)}</optgroup>)}
            </select>
          )}
        </div>
        {levels && <p className="lvl-src">{levels.source === "thesis" ? "From the desk's thesis" : "Daily pivot levels"}</p>}
        {levels ? levels.rows.map((r) => (
          <button type="button" key={r.label} className="lvl-row" onClick={() => openLevel?.({ symbol: levels.symbol, level: r.level, label: r.label })} title="Alert, pin or ask about this level">
            <span>{r.label}</span><b>{num(r.level)}</b>
            <i aria-hidden="true"><i data-side={r.level >= levels.spot ? "up" : "down"} style={{ width: `${Math.max(4, (Math.abs(r.level - levels.spot) / reach) * 100)}%` }} /></i>
            <em>{signed(r.level - levels.spot)}</em>
          </button>
        )) : market.status === "loading" || lp.loading ? <p>Loading levels…</p> : <div className="today-row"><p>{lp.pick ? `No levels for ${lp.pick} right now.` : "No priced levels yet."}</p><button type="button" className="btn btn-sm" onClick={onRefresh}>Refresh</button></div>}
      </section>

      <button type="button" className="card today-tile" onClick={() => onGo("calendar")}>
        <span className="today-k"><b>NEXT EVENT</b></span>
        {next ? <><strong>{countdown(next.inMinutes)}</strong><span>{next.event.event}</span><small>{next.event.time} · {next.event.importance || "low"} impact</small></> : <><strong>—</strong><span>Nothing scheduled ahead</span><small>Open the calendar</small></>}
      </button>
      <button type="button" className="card today-tile" onClick={onAlerts}>
        <span className="today-k"><b>ALERTS</b></span>
        <strong>{hits.length}<small> of {alerts.length} hit</small></strong>
        {hits[0] ? <><span>{hits[0].symbol} crossed {num(hits[0].level)}</span><small>{hits[0].triggeredAt ? new Date(hits[0].triggeredAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""}</small></> : <><span>{alerts.length ? "Watching your levels" : "None armed"}</span><small>{alerts.length ? "Nothing has crossed" : "Tap a level to arm one"}</small></>}
      </button>

      {story && (
        <button type="button" className="card today-wire" onClick={() => onGo("news")}>
          <span className="today-k"><b>ON THE WIRE</b><span>{story.source}</span></span>
          <span>{story.title}</span>
        </button>
      )}
      <button type="button" className="btn btn-brass today-brief" onClick={onBriefing}><Play size={16} /> {heard ? "Hear Jack's briefing again" : "Hear Jack's briefing"}</button>
    </div>
  );
};

/** Everything the briefing is built from, gathered in one place so the player and tests agree. */
export const briefingFrom = ({ call, leadName, market, points, news, events, parseLevel }) => buildBriefing({
  call, leadName, events, next: nextTimedEvent(events),
  levels: todayLevels(call?.thesis, market?.tickers || [], points, parseLevel),
  tickers: market?.tickers || [], headline: news?.headlines?.[0]?.title || "",
});

/* ---------------- track record ---------------- */

const RECORD_NOTE = "Calls graded at the 4:00pm ET close. Flat days don't count toward the hit rate. For information and education only. Not financial advice. Past calls do not predict future ones.";

/** The card drawn as a PNG, so it can be posted anywhere. Always on the dark palette. */
function recordImage(r) {
  const W = 1080, H = 1080, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const text = (s, x, y, font, color, align = "left") => { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y); };
  const sans = "'Space Grotesk', sans-serif", mono = "'JetBrains Mono', monospace", dim = "#9FB0C4";
  g.fillStyle = "#0B0F14"; g.fillRect(0, 0, W, H);
  text("OVERWATCH", 70, 118, `700 44px ${sans}`, "#E6EDF5");
  const w = g.measureText("OVERWATCH ").width;
  text("//", 70 + w, 118, `700 44px ${sans}`, "#6FA8FF");
  text(`LAST ${r.total} GRADED CALLS`, W - 70, 114, `500 25px ${mono}`, dim, "right");
  text(`${r.rate}%`, 64, 340, `700 190px ${mono}`, "#E6EDF5");
  text("hit rate", W - 70, 280, `600 42px ${sans}`, "#E6EDF5", "right");
  text(`${r.hit} right · ${r.miss} wrong · ${r.flat} flat`, W - 70, 334, `500 28px ${mono}`, dim, "right");
  const step = (W - 140) / Math.max(r.results.length, 12);
  r.results.forEach((x, i) => {
    g.fillStyle = x === "hit" ? "#6EE7A0" : x === "miss" ? "#F87171" : "#5B6B80";
    const h = x === "hit" ? 80 : x === "miss" ? 44 : 22;
    g.fillRect(70 + i * step, 470 - h, step * 0.72, h);
  });
  [["Current streak", r.streak ? `${r.streak.n} ${r.streak.result === "hit" ? "right" : "wrong"}` : "—"], ["Best call", r.best ? signed(r.best.move, 1, "%") : "—"], ["Worst call", r.worst ? signed(r.worst.move, 1, "%") : "—"]].forEach(([k, v], i) => {
    text(k, 70 + i * 320, 556, `500 25px ${sans}`, dim);
    text(v, 70 + i * 320, 606, `700 40px ${mono}`, "#E6EDF5");
  });
  r.leads.slice(0, 5).forEach((l, i) => {
    const y = 700 + i * 54, p = PERSONAS[l.id] || PERSONAS.jack;
    g.fillStyle = p.color; g.beginPath(); g.arc(88, y - 10, 19, 0, Math.PI * 2); g.fill();
    text(p.mark, 88, y - 3, `700 17px ${sans}`, "#0B0F14", "center");
    text(p.name, 124, y, `600 29px ${sans}`, "#E6EDF5");
    text(l.rate == null ? "—" : `${l.hit} of ${l.hit + l.miss}`, W - 70, y, `500 28px ${mono}`, "#C5D0DD", "right");
  });
  text("Graded at the 4:00pm ET close. Flat days don't count. Not financial advice.", 70, 1000, `500 23px ${sans}`, dim);
  text("Past calls do not predict future ones.", 70, 1034, `500 23px ${sans}`, dim);
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}

export const TrackRecordCard = ({ archive, notify }) => {
  const r = useMemo(() => trackRecord(archive), [archive]);
  if (!r.total || r.rate === null) return null;
  const share = async () => {
    try {
      await document.fonts?.ready;
      const blob = await recordImage(r);
      const file = new File([blob], "overwatch-track-record.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] }) && window.matchMedia("(pointer:coarse)").matches) {
        await navigator.share({ files: [file], title: "Overwatch track record" });
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      notify?.("Track record image saved", "ok");
    } catch (e) {
      if (e?.name !== "AbortError") notify?.("Couldn't make the image", "err");
    }
  };
  return (
    <section className="card record" aria-label="Track record">
      <div className="today-k"><b>TRACK RECORD</b><span>Last {r.total} graded call{r.total === 1 ? "" : "s"}</span></div>
      <div className="record-top"><strong>{r.rate}%</strong><div><b>hit rate</b><span>{r.hit} right · {r.miss} wrong · {r.flat} flat</span></div></div>
      <div className="record-strip" role="img" aria-label={`Oldest to newest: ${r.results.join(", ")}`}>{r.results.map((x, i) => <i key={i} data-r={x} />)}</div>
      <div className="record-stats">
        <div><span>Current streak</span><b>{r.streak.n} {r.streak.result === "hit" ? "right" : "wrong"}</b></div>
        <div><span>Best call</span><b>{r.best ? signed(r.best.move, 1, "%") : "—"}</b></div>
        <div><span>Worst call</span><b>{r.worst ? signed(r.worst.move, 1, "%") : "—"}</b></div>
      </div>
      <div className="record-leads">
        {r.leads.map((l) => (
          <div key={l.id}><LeadMark id={l.id} size={24} /><span>{(PERSONAS[l.id] || PERSONAS.jack).name}</span><i><i style={{ width: `${l.rate || 0}%`, background: (PERSONAS[l.id] || PERSONAS.jack).color }} /></i><b>{l.rate == null ? "—" : `${l.hit} of ${l.hit + l.miss}`}</b></div>
        ))}
      </div>
      <small>{RECORD_NOTE}</small>
      <button type="button" className="btn btn-brass" onClick={share}><Share2 size={15} /> Share this card</button>
    </section>
  );
};

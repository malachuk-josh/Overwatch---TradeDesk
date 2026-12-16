// Talk to the desk: a voice conversation with any of the five desk leads, each in their own voice,
// that runs the app for you. Jack, the head trader, is who you get by default.
//
// Built the way Barnabas is, because it works:
//   * The conversation lives above the pages. It's mounted once for the whole app, keeps listening
//     and talking while you move around, and survives every tab change.
//   * One tap starts it: the raised mic in the bottom nav (phone) or the Talk button in the header
//     (desktop). The tap itself starts the microphone and unlocks audio — the only moment phones
//     allow either.
//   * While it's live, a slim bar shows who's talking with mic, keyboard and end buttons; tap it for
//     the whole conversation in a panel that floats over the desk without blocking it.
//   * The leads can work the app: open views, theses and briefs, change the Lab's instrument, arm
//     alerts, pin notes, refresh, build a thesis, hand you to another lead. The server checks each
//     request and streams it here as an `action`; App.jsx carries it out.
//
// The voice loop itself is Barnabas's: you speak (Deepgram streaming, or the browser's own
// recognition), the turn streams back from /api/voice?op=chat as newline-delimited JSON, and each
// finished sentence is spoken in the lead's voice while the rest is still arriving. Talking over a
// lead interrupts them, and the next turn tells them what you actually heard.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Mic from "lucide-react/dist/esm/icons/mic.mjs";
import MicOff from "lucide-react/dist/esm/icons/mic-off.mjs";
import Square from "lucide-react/dist/esm/icons/square.mjs";
import Send from "lucide-react/dist/esm/icons/send.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import Keyboard from "lucide-react/dist/esm/icons/keyboard.mjs";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down.mjs";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw.mjs";
import AudioLines from "lucide-react/dist/esm/icons/audio-lines.mjs";
import { PERSONAS } from "./personas.js";
import { SentenceChunker } from "./voice/chunker.js";
import { BrowserSpeaker, CloudSpeaker } from "./voice/speakers.js";
import { BrowserListener, DeepgramListener, browserRecognitionAvailable } from "./voice/listeners.js";
import { playEarcon, unlockEarcons } from "./voice/earcons.js";
import { talkStore, useTalkState } from "./voice/talkStore.js";

const LEADS = Object.keys(PERSONAS);
const DEFAULT_LEAD = "jack";
// Mirrors the server's filler lists (api/voice.js FILLERS) by count; the server holds the words.
const FILLER_COUNT = 4;
// If the first words aren't back this quickly, the lead says "Mm." so there's no dead air.
const FILLER_DELAY_MS = 250;
// Hands-free listening streams to a paid service: let go of the mic after this long with no speech.
const HANDS_FREE_IDLE_MS = 3 * 60 * 1000;

const stored = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
};
const store = (key, on) => {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // storage blocked: the setting lasts this visit
  }
};

const localTime = () => `${new Date().toLocaleString("en-US", { timeZone: "America/New_York", weekday: "long", hour: "numeric", minute: "2-digit" })} ET`;
const clock = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

function statusText(status, handsFree, name) {
  if (status === "listening") return handsFree ? "Listening — just talk. Tap the mic to stop." : "Listening — tap the mic when you're done";
  if (status === "thinking") return `${name} is thinking…`;
  if (status === "speaking") return handsFree ? `${name} is talking — talk to interrupt` : `${name} is talking — tap the mic to interrupt`;
  return handsFree ? "Tap the mic for a hands-free conversation" : `Tap the mic and talk to ${name}`;
}

const VIEW_LABEL = {
  pulse: "Market Pulse", news: "News Intel", calendar: "Calendar", "lab-research": "Research Lab", "lab-algo": "Algo Lab",
  "lab-thesis": "Thesis Lab", "library-journal": "Jack's Journal", "library-theses": "Thesis Archive",
  "library-research": "Research Archive", "library-scoreboard": "Scoreboard", alerts: "Price alerts", notes: "Desk notes", settings: "Settings",
};

/** A short line for what a lead just did in the app, shown under their reply. */
export function actionLabel(a) {
  switch (a.action) {
    case "view": return `Opened ${VIEW_LABEL[a.view] || a.view}`;
    case "instrument": return `Lab focus: ${a.symbol}`;
    case "thesis": return "Opened a saved thesis";
    case "brief": return "Opened a research brief";
    case "alert": return `Alert armed: ${a.symbol} ${a.level}`;
    case "note": return "Pinned to the desk note";
    case "refresh": return "Refreshing the desk";
    case "build": return `Building a thesis${a.symbol ? ` on ${a.symbol}` : ""}`;
    case "theme": return `${a.mode === "light" ? "Light" : "Dark"} mode`;
    case "handoff": return `Over to ${PERSONAS[a.lead]?.name || a.lead}`;
    default: return "";
  }
}

let nextId = 1;

export default function DeskTalk({ auth, getSnapshot, terms = [], onAction, lightMode = false }) {
  const signedIn = Boolean(auth?.signedIn);
  // useAuthSync hands back a new object on every app render. Anything keyed on it (the speaker,
  // above all) would be torn down and rebuilt mid-sentence, so the token getter is read through a
  // ref and stays the same function for the session's lifetime.
  const tokenRef = useRef(auth?.getToken);
  tokenRef.current = auth?.getToken;
  const getToken = useCallback(() => (tokenRef.current ? tokenRef.current() : Promise.resolve(null)), []);
  const snapshotRef = useRef(getSnapshot);
  snapshotRef.current = getSnapshot;
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const termsRef = useRef(terms);
  termsRef.current = terms;

  const [lead, setLead] = useState(DEFAULT_LEAD);
  // One thread per desk lead, so switching from Jack to Mike and back picks up where you were.
  const [threads, setThreads] = useState({});
  const [status, setStatus] = useState("idle");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState(null);
  const [hint, setHint] = useState(null);
  const [draft, setDraft] = useState("");
  const [setup, setSetup] = useState(null);
  const [speak, setSpeak] = useState(() => stored("overwatch:talk:speak", true));
  // Hands-free is the natural way to drive the desk by voice, so it's on unless you've turned it off.
  const [handsFreePref, setHandsFreePref] = useState(() => stored("overwatch:talk:handsfree", true));
  // "hidden": nothing on screen. "bar": the slim live bar. "panel": the whole conversation.
  const [view, setView] = useState("hidden");
  // Voice check: what this device actually reports, so a silent desk can be diagnosed from a screenshot.
  const [checkOpen, setCheckOpen] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const [lastTurn, setLastTurn] = useState(null);

  const cloudListening = Boolean(setup?.stt);
  const handsFree = handsFreePref && cloudListening;
  const voiceSource = setup?.tts ? setup.voices?.[lead] || "none" : "none";
  const cloudVoice = voiceSource !== "none";
  const name = PERSONAS[lead].name;
  const turns = threads[lead] || [];

  // Everything an async callback (a listener event, a stream) reads goes through a ref, so a
  // hands-free utterance sent minutes after listening began still sees the current conversation.
  const leadRef = useRef(lead);
  leadRef.current = lead;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const cloudVoiceRef = useRef(cloudVoice);
  cloudVoiceRef.current = cloudVoice;
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;

  const speaker = useRef(null);
  const listener = useRef(null);
  const streamOpen = useRef(false);
  const ignoreReply = useRef(false);
  const pendingInterrupt = useRef(null);
  const pendingHandoff = useRef(null);
  const pendingQuestion = useRef(null);
  const pushBuffer = useRef([]);
  const lastFiller = useRef(-1);
  const idleTimer = useRef(null);
  const transcriptRef = useRef(null);
  const inputRef = useRef(null);

  // What's set up on the server: Claude, the voices, the listening service. Read once at sign-in,
  // so the first tap already knows whether to listen through Deepgram.
  useEffect(() => {
    if (!signedIn || setup) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const token = await getToken();
        const r = await fetch("/api/voice?op=status", { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        const body = await r.json().catch(() => ({}));
        if (!cancelled) setSetup(r.ok ? body : { chat: false, error: body.error });
      } catch {
        if (!cancelled) setSetup({ chat: false, error: "Couldn't reach the desk." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, setup, getToken]);

  const updateThread = useCallback((forLead, fn) => setThreads((all) => ({ ...all, [forLead]: fn(all[forLead] || []) })), []);

  const settle = useCallback(() => {
    if (speaker.current?.busy() || streamOpen.current) return;
    // A hand-off waits until the lead has finished their line ("Here's Mike."), then the next lead
    // takes the conversation — and picks up the question if there was one.
    const h = pendingHandoff.current;
    if (h) {
      pendingHandoff.current = null;
      pendingQuestion.current = h.question ? { text: h.question } : null;
      setLead(h.lead);
    }
    setStatus(listener.current && handsFreeRef.current ? "listening" : "idle");
  }, []);

  // A speaker for this lead: their ElevenLabs voice when one is set, a tuned device voice otherwise.
  useEffect(() => {
    speaker.current?.stop();
    const opts = {
      lead,
      getToken,
      onStart: () => setStatus("speaking"),
      onIdle: () => settle(),
      onError: (message) => {
        const m = message || `${PERSONAS[lead].name}'s voice didn't load for one sentence. The text is on screen.`;
        setError(m);
        setVoiceError(m);
        settle();
      },
    };
    speaker.current = cloudVoice ? new CloudSpeaker(opts) : new BrowserSpeaker(opts);
  }, [lead, cloudVoice, getToken, settle]);

  // Fillers are fetched once the conversation is actually in use, not on every app load.
  useEffect(() => {
    if (view !== "hidden" && cloudVoice && speaker.current?.warmFillers) speaker.current.warmFillers(FILLER_COUNT);
  }, [view, lead, cloudVoice]);

  const micOn = useRef(false);
  const micChime = useCallback((on) => {
    if (micOn.current === on) return;
    micOn.current = on;
    playEarcon(on ? "on" : "off");
  }, []);

  const stopListening = useCallback(() => {
    clearTimeout(idleTimer.current);
    if (listener.current) micChime(false);
    listener.current?.close();
    listener.current = null;
    setInterim("");
  }, [micChime]);

  const hush = useCallback(() => {
    speaker.current?.stop();
    stopListening();
    if (streamOpen.current) ignoreReply.current = true;
    pendingHandoff.current = null;
    setStatus("idle");
  }, [stopListening]);
  useEffect(() => () => hush(), [hush]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, interim, view]);

  function interrupt() {
    const wasSpeaking = speaker.current?.busy() ?? false;
    speaker.current?.stop();
    pendingHandoff.current = null;
    if (streamOpen.current || wasSpeaking) {
      ignoreReply.current = true;
      pendingInterrupt.current = speaker.current?.lastHeard || "(nothing yet)";
    }
  }

  async function send(text, via, forLead = leadRef.current) {
    const clean = text.trim();
    if (!clean || !signedIn) return;
    setError(null);
    setHint(null);
    // The history the lead sees is the whole of each reply, including any part you cut off.
    const history = (threadsRef.current[forLead] || []).map((t) => ({ role: t.role === "trader" ? "user" : "assistant", text: `${t.text}${t.unheard}` }));
    const replyId = nextId++;
    updateThread(forLead, (t) => [...t, { id: nextId++, role: "trader", text: clean, unheard: "" }, { id: replyId, role: "lead", text: "", unheard: "", acts: [] }]);
    setStatus("thinking");
    ignoreReply.current = false;
    if (speaker.current) speaker.current.lastHeard = "";
    const interruptedAfter = pendingInterrupt.current || undefined;
    pendingInterrupt.current = null;

    const update = (fn) => updateThread(forLead, (t) => t.map((x) => (x.id === replyId ? fn(x) : x)));
    // "Speak replies" means every reply, typed or spoken.
    const voiced = speakRef.current;
    const chunker = new SentenceChunker();
    const say = (s) => {
      if (voiced && !ignoreReply.current) speaker.current?.speak(s);
    };
    streamOpen.current = true;
    let gotText = false;
    const fillerTimer = voiced && cloudVoiceRef.current
      ? setTimeout(() => {
        if (gotText || ignoreReply.current) return;
        let i = Math.floor(Math.random() * FILLER_COUNT);
        if (i === lastFiller.current) i = (i + 1) % FILLER_COUNT;
        lastFiller.current = i;
        speaker.current?.filler?.(i, "");
      }, FILLER_DELAY_MS)
      : null;

    try {
      const token = await getToken();
      let context = null;
      try {
        context = snapshotRef.current?.() || null;
      } catch {
        // a snapshot that fails to build just means the lead talks without the board
      }
      const res = await fetch("/api/voice?op=chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ lead: forLead, text: clean, history, context, interruptedAfter, localTime: localTime() }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "The desk couldn't answer just now.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          let event;
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          if (event.type === "text") {
            gotText = true;
            if (ignoreReply.current) update((t) => ({ ...t, unheard: t.unheard + event.text }));
            else {
              update((t) => ({ ...t, text: t.text + event.text }));
              chunker.push(event.text).forEach(say);
            }
          } else if (event.type === "action") {
            const label = actionLabel(event);
            if (label) update((t) => ({ ...t, acts: [...(t.acts || []), label] }));
            if (event.action === "handoff") {
              if (!ignoreReply.current && PERSONAS[event.lead]) pendingHandoff.current = { lead: event.lead, question: event.question || "" };
            } else {
              try {
                actionRef.current?.(event);
              } catch {
                // one failed action shouldn't end the conversation
              }
            }
          } else if (event.type === "error") {
            setError(event.message);
          }
        }
      }
      chunker.flush().forEach(say);
      setLastTurn({ ok: gotText, voiced, at: clock() });
    } catch (err) {
      setLastTurn({ ok: false, error: err instanceof Error ? err.message : "failed", at: clock() });
      setError(err instanceof Error ? err.message : "The desk couldn't answer just now.");
      // An empty reply bubble says nothing useful: drop it.
      updateThread(forLead, (t) => t.filter((x) => x.id !== replyId || x.text || x.unheard || x.acts?.length));
    } finally {
      if (fillerTimer) clearTimeout(fillerTimer);
      streamOpen.current = false;
      settle();
    }
  }
  const sendRef = useRef(send);
  sendRef.current = send;

  // After a hand-off the new lead's speaker exists (the effect above ran first): they take the question.
  useEffect(() => {
    const q = pendingQuestion.current;
    if (!q) return;
    pendingQuestion.current = null;
    sendRef.current(q.text, "voice", lead);
  }, [lead]);

  function resetIdle(continuous) {
    if (!continuous) return;
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      if (!listener.current || streamOpen.current || speaker.current?.busy()) return;
      stopListening();
      setStatus("idle");
      setHint("Stopped listening after a few quiet minutes. Tap the mic to pick it back up.");
    }, HANDS_FREE_IDLE_MS);
  }

  async function startListening(continuous) {
    let pushFallback = false;
    setError(null);
    setHint(null);
    speaker.current?.unlock();
    unlockEarcons();
    pushBuffer.current = [];
    const events = {
      onInterim: (text) => {
        setInterim(text);
        resetIdle(continuous);
        // Hands-free: talking over the lead interrupts (two words, so a cough doesn't).
        if (continuous && text.split(/\s+/).filter(Boolean).length >= 2 && (speaker.current?.busy() || streamOpen.current) && !ignoreReply.current) {
          interrupt();
          setStatus("listening");
        }
      },
      onUtterance: (text) => {
        resetIdle(continuous);
        if (continuous && !pushFallback) {
          if (speaker.current?.busy() || streamOpen.current) interrupt();
          sendRef.current(text, "voice");
        } else {
          pushBuffer.current.push(text);
        }
      },
      onError: (message) => setError(message),
      onClose: () => {
        clearTimeout(idleTimer.current);
        listener.current = null;
        micChime(false);
        setInterim("");
        if (!continuous || pushFallback) {
          const text = pushBuffer.current.join(" ").trim();
          pushBuffer.current = [];
          if (text) sendRef.current(text, "voice");
          else setStatus((s) => (s === "listening" ? "idle" : s));
        } else {
          setStatus((s) => (s === "listening" ? "idle" : s));
        }
      },
    };
    const l = cloudListening ? new DeepgramListener({ events, getToken, terms: termsRef.current }) : new BrowserListener({ events });
    listener.current = l;
    setStatus("listening");
    resetIdle(continuous);
    try {
      await l.start();
      micChime(true);
    } catch (err) {
      l.close();
      // Listening service down: fall back to the browser's own recognition, push-to-talk.
      if (cloudListening && browserRecognitionAvailable()) {
        const fallback = new BrowserListener({ events: { ...events, onUtterance: (t) => pushBuffer.current.push(t) } });
        pushFallback = true;
        listener.current = fallback;
        try {
          await fallback.start();
          micChime(true);
          setHint("Hands-free listening isn't available right now, so this uses your device's speech recognition. Tap the mic when you're done.");
          return;
        } catch {
          // fall through
        }
      }
      listener.current = null;
      setStatus("idle");
      setError(err instanceof Error ? err.message : "Couldn't start listening.");
    }
  }

  // The mic, from anywhere: the nav button, the header, the bar, the panel.
  function onMic() {
    if (!signedIn || (setup && !setup.chat)) {
      setView("panel");
      return;
    }
    if (view === "hidden") setView("bar");
    if (handsFree) {
      if (listener.current) {
        interrupt();
        stopListening();
        setStatus("idle");
      } else {
        startListening(true);
      }
      return;
    }
    if (status === "listening") {
      listener.current?.finish();
      return;
    }
    if (status === "speaking" || status === "thinking") interrupt();
    startListening(false);
  }
  const micRef = useRef(onMic);
  micRef.current = onMic;

  useEffect(() => talkStore.register({ mic: () => micRef.current(), open: () => setView("panel") }), []);
  useEffect(() => {
    talkStore.set({ status, lead, leadName: name, live: view !== "hidden", ready: true });
  }, [status, lead, name, view]);

  // While the conversation is on screen, the page makes room for it (toasts and the page bottom).
  useEffect(() => {
    document.body.classList.toggle("talk-on", view !== "hidden");
    return () => document.body.classList.remove("talk-on");
  }, [view]);

  useEffect(() => {
    if (view !== "panel") return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        setView("bar");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [view]);

  function pickLead(id) {
    if (id === leadRef.current) return;
    // Keep listening if hands-free: the next thing you say goes to the new lead.
    speaker.current?.stop();
    if (streamOpen.current) ignoreReply.current = true;
    pendingInterrupt.current = null;
    pendingHandoff.current = null;
    setLead(id);
    setError(null);
    setStatus(listener.current && handsFreeRef.current ? "listening" : "idle");
  }

  function end() {
    hush();
    setView("hidden");
  }

  function typed(e) {
    e.preventDefault();
    // Sending is a tap: the one moment phones allow audio to be switched on for what follows.
    speaker.current?.unlock();
    unlockEarcons();
    const text = draft;
    setDraft("");
    if (status === "speaking" || status === "thinking") interrupt();
    send(text, "text");
  }

  if (view === "hidden" || typeof document === "undefined") return null;

  const voiceLabel = voiceSource === "own" ? `${name}'s own voice` : voiceSource === "auto" ? `${name}'s voice (auto-picked)` : voiceSource === "shared" ? "Shared desk voice" : "Device voice";
  const micSupported = cloudListening || browserRecognitionAvailable();
  const listening = status === "listening";
  const lastReply = [...turns].reverse().find((t) => t.role === "lead" && (t.text || t.acts?.length));
  const barLabel = listening ? (interim || `${name} is listening`) : status === "thinking" ? `${name} is thinking…` : status === "speaking" ? `${name} is talking` : name;
  const barSub = error || hint || (!listening && lastReply ? lastReply.text || lastReply.acts?.at(-1) : "") || (status === "idle" ? statusText("idle", handsFree, name) : "");
  const MicGlyph = listening && handsFree ? MicOff : listening ? Square : Mic;

  const layer = (
    <div className={`talk-layer${lightMode ? " light" : ""}`} data-view={view}>
      {view === "bar" ? (
        <div className="talk-bar" data-state={status} role="region" aria-label="Talk to the desk">
          <button type="button" className="talk-bar-main" onClick={() => setView("panel")} aria-label="Open the conversation">
            <span className="talk-bar-dot" aria-hidden="true" />
            <span className="talk-bar-text">
              <strong>{barLabel}</strong>
              {barSub && <span className={`talk-bar-last${error ? " is-error" : ""}`}>{barSub}</span>}
            </span>
          </button>
          <button
            type="button"
            className="talk-bar-btn"
            aria-label="Type instead"
            onClick={() => {
              if (listener.current) {
                stopListening();
                setStatus("idle");
              }
              setView("panel");
              window.requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            <Keyboard size={18} />
          </button>
          <button type="button" className="talk-bar-btn talk-bar-mic" aria-pressed={listening} aria-label={listening ? "Stop listening" : `Talk to ${name}`} onClick={onMic} disabled={!micSupported}>
            <MicGlyph size={18} />
          </button>
          <button type="button" className="talk-bar-btn" aria-label="End conversation" onClick={end}>
            <X size={18} />
          </button>
        </div>
      ) : (
        <div className="talk-panel" role="region" aria-label="Talk to the desk">
          <div className="talk-head">
            <AudioLines size={16} className="talk-head-icon" />
            <span className="disp talk-title">TALK TO THE DESK</span>
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => setView("bar")} aria-label="Minimize the conversation" title="Minimize (Esc)"><ChevronDown size={16} /></button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={end} aria-label="End conversation"><X size={15} /></button>
          </div>

          {!signedIn ? (
            <div className="talk-empty">
              Sign in to talk with the desk. Every lead can talk you through today's board, the thesis and
              the levels that matter — and run the app for you while you listen. Jack picks up first.
            </div>
          ) : setup && !setup.chat ? (
            <div className="talk-empty">{setup.error || "The desk isn't connected to Claude yet (ANTHROPIC_API_KEY)."}</div>
          ) : (
            <>
              <div className="talk-leads" role="radiogroup" aria-label="Who you're talking to">
                {LEADS.map((id) => (
                  <button key={id} type="button" role="radio" aria-checked={lead === id} className={`talk-lead${lead === id ? " on" : ""}`} onClick={() => pickLead(id)} title={PERSONAS[id].style}>
                    {PERSONAS[id].name}
                    {id === DEFAULT_LEAD && <span className="talk-lead-tag">head trader</span>}
                  </button>
                ))}
              </div>

              <div className="talk-transcript" ref={transcriptRef} aria-live="polite">
                {!turns.length && !interim && (
                  <div className="talk-hint">
                    {lead === DEFAULT_LEAD
                      ? "Ask Jack where the desk stands — or tell him what to open: \"show me the calendar\", \"switch the Lab to Nvidia\", \"arm an alert on SPY at 600\"."
                      : `Ask ${name} how they'd read today's board, or have them open anything on the desk.`}
                  </div>
                )}
                {turns.map((t) => (
                  <div key={t.id} className={`talk-turn ${t.role}`}>
                    {t.role === "lead" && <span className="talk-who">{name}</span>}
                    <span className="talk-text">
                      {t.text}
                      {t.unheard && <span className="talk-unheard" title="You cut in here — this part wasn't spoken">{t.unheard}</span>}
                      {t.role === "lead" && !t.text && !t.unheard && !t.acts?.length && <span className="talk-dots" aria-label="thinking">…</span>}
                    </span>
                    {t.acts?.length > 0 && (
                      <span className="talk-acts">
                        {t.acts.map((a, i) => <span key={i} className="talk-act">{a}</span>)}
                      </span>
                    )}
                  </div>
                ))}
                {interim && <div className="talk-turn trader interim"><span className="talk-text">{interim}</span></div>}
              </div>

              {error && <div className="talk-error" role="status">{error}</div>}
              {hint && !error && <div className="talk-hint-line" role="status">{hint}</div>}

              <div className="talk-mic-row">
                <button
                  type="button"
                  className={`talk-mic ${status}`}
                  onClick={onMic}
                  disabled={!micSupported}
                  aria-label={listening ? (handsFree ? "Stop listening" : "Done talking") : status === "idle" ? `Talk to ${name}` : `Interrupt ${name}`}
                >
                  <MicGlyph size={24} />
                </button>
                <div className="talk-status">{micSupported ? statusText(status, handsFree, name) : "Voice input isn't available in this browser — type below."}</div>
              </div>

              <form className="talk-type" onSubmit={typed}>
                <input ref={inputRef} className="bd-in" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Or type to ${name}…`} aria-label={`Message ${name}`} maxLength={4000} enterKeyHint="send" />
                <button className="btn btn-sm" type="submit" disabled={!draft.trim()} aria-label="Send"><Send size={14} /></button>
              </form>

              <div className="talk-prefs">
                <label><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); store("overwatch:talk:speak", e.target.checked); if (!e.target.checked) speaker.current?.stop(); }} /> Speak replies</label>
                {cloudListening && (
                  <label><input type="checkbox" checked={handsFreePref} disabled={status !== "idle"} onChange={(e) => { setHandsFreePref(e.target.checked); store("overwatch:talk:handsfree", e.target.checked); }} /> Hands-free</label>
                )}
                <span className="talk-voice">{voiceLabel}</span>
                {turns.length > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => { speaker.current?.stop(); if (streamOpen.current) ignoreReply.current = true; updateThread(lead, () => []); }}>
                    <RotateCcw size={12} /> New conversation
                  </button>
                )}
              </div>

              <button type="button" className="btn btn-ghost btn-sm talk-check-toggle" aria-expanded={checkOpen} onClick={() => setCheckOpen((v) => !v)}>
                {checkOpen ? "Hide voice check" : "Voice check"}
              </button>
              {checkOpen && <VoiceCheck
                rows={[
                  ["Signed in", signedIn ? "yes" : "no"],
                  ["Desk server", !setup ? "checking…" : setup.error ? setup.error : `Claude ${setup.chat ? "on" : "OFF"} · voices ${setup.tts ? "on" : "off"} · listening ${setup.stt ? "on" : "off"}`],
                  [`${name} speaks with`, voiceLabel],
                  ["Speak replies", speak ? "on" : "OFF"],
                  ["Listening", cloudListening ? `Deepgram${handsFree ? ", hands-free" : ", push-to-talk"}` : browserRecognitionAvailable() ? "device recognition, push-to-talk" : "not available"],
                  ["Device speech", typeof speechSynthesis === "undefined" ? "not available" : `${speechSynthesis.getVoices().length} voices${speechSynthesis.paused ? " · paused" : ""}`],
                  ["Audio session", typeof navigator !== "undefined" && navigator.audioSession ? navigator.audioSession.type : "not supported"],
                  ["App mode", window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone ? "home-screen app" : "browser"],
                  ["Last reply", !lastTurn ? "none yet" : lastTurn.ok ? `text arrived ${lastTurn.at}${lastTurn.voiced ? ", sent to voice" : ", not voiced"}` : `failed ${lastTurn.at}: ${lastTurn.error || "no text"}`],
                  ["Last voice error", voiceError || "none"],
                ]}
                onTest={() => {
                  // Everything here runs inside the tap, the one moment iOS lets audio start.
                  speaker.current?.unlock();
                  unlockEarcons();
                  playEarcon("on");
                  setVoiceError(null);
                  speaker.current?.stop();
                  speaker.current?.speak(`${name} here. If you can hear this, the desk voice works.`);
                }}
              />}
              <div className="talk-foot">Fictional desk characters — not financial advice.</div>
            </>
          )}
        </div>
      )}
    </div>
  );
  // Portaled to document.body like the bottom nav, and for the same reason: a fixed layer inside
  // .bd-root can be captured by anything that element grows (see tests/layout-safety.test.js).
  return createPortal(layer, document.body);
}

function VoiceCheck({ rows, onTest }) {
  return (
    <div className="talk-check" role="region" aria-label="Voice check">
      <button type="button" className="btn btn-sm" onClick={onTest}><AudioLines size={13} /> Test voice</button>
      <div className="talk-check-note">You should hear a chime, then the lead speak. Screenshot this panel if either is missing.</div>
      <dl>
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}

/** The raised mic in the middle of the phone's bottom nav. One tap and you're talking. */
export function NavTalkButton() {
  const s = useTalkState();
  const live = s.status !== "idle";
  return (
    <button type="button" className="bd-bnav-talk" data-state={s.status} aria-pressed={s.status === "listening"} aria-label={live ? `${s.leadName}: ${s.status}` : `Talk to ${s.leadName}`} onClick={() => talkStore.mic()}>
      <Mic size={26} />
    </button>
  );
}

/** The desktop header's Talk button: the same one tap, with words on it. */
export function HeaderTalkButton() {
  const s = useTalkState();
  const label = s.status === "listening" ? "Listening…" : s.status === "thinking" ? `${s.leadName} is thinking` : s.status === "speaking" ? `${s.leadName} is talking` : `Talk to ${s.leadName}`;
  return (
    <button type="button" className="btn talk-cta" data-state={s.status} aria-pressed={s.status === "listening"} onClick={() => talkStore.mic()} title="Talk to the desk — ask, or tell it what to open">
      <Mic size={15} />
      {label}
    </button>
  );
}

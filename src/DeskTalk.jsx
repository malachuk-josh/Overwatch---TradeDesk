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
//   * Two ways to talk. Walkie-talkie (the default, and right for a public place): tap, talk, and the
//     mic closes when you stop. Hands-free (somewhere private): the mic stays open between replies.
//     With the listening service you can talk over a lead to cut in; on the device's own
//     recognition the mic reopens after each reply, and a tap cuts in.
//   * The leads can work the app: open views and theses, change the Lab's instrument, arm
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
import Activity from "lucide-react/dist/esm/icons/activity.mjs";
import MicOff from "lucide-react/dist/esm/icons/mic-off.mjs";
import Square from "lucide-react/dist/esm/icons/square.mjs";
import Send from "lucide-react/dist/esm/icons/send.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import Keyboard from "lucide-react/dist/esm/icons/keyboard.mjs";
import ChevronDown from "lucide-react/dist/esm/icons/chevron-down.mjs";
import Maximize2 from "lucide-react/dist/esm/icons/maximize-2.mjs";
import Minimize2 from "lucide-react/dist/esm/icons/minimize-2.mjs";
import RotateCcw from "lucide-react/dist/esm/icons/rotate-ccw.mjs";
import { deskMemory } from "./memory.jsx";
import { PERSONAS } from "./personas.js";
import { SentenceChunker } from "./voice/chunker.js";
import { BrowserSpeaker, CloudSpeaker } from "./voice/speakers.js";
import { BrowserListener, DeepgramListener, browserRecognitionAvailable, listMics, releaseMic, savedMic } from "./voice/listeners.js";
import { playEarcon, unlockEarcons } from "./voice/earcons.js";
import { PHONE_MAX } from "./layout.js";
import { talkStore, useTalkState } from "./voice/talkStore.js";
import { THEMES, themeClass } from "./theme.js";

const LEADS = Object.keys(PERSONAS);
const DEFAULT_LEAD = "jack";
// Mirrors the server's filler lists (api/voice.js FILLERS) by count; the server holds the words.
const FILLER_COUNT = 4;
// If the first words aren't back this quickly, the lead says "Mm." so there's no dead air.
const FILLER_DELAY_MS = 250;
// Hands-free lets go of the mic after this long with nobody talking (and stops streaming to a paid
// listening service). Long on a computer, where you leave it running and work in other apps.
const HANDS_FREE_IDLE_MS = (globalThis.matchMedia?.("(pointer:fine)").matches ? 60 : 3) * 60 * 1000;
// On the device's recognition, hands-free reopens the mic this long after a lead stops talking, so
// the tail of their voice isn't heard as you.
const REOPEN_DELAY_MS = 300;
const LEARN_AFTER_MS = 5 * 60 * 1000;
const MODE_KEY = "overwatch:talk:mode";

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

const clock = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" });

const storedMode = () => {
  try {
    return localStorage.getItem(MODE_KEY) === "handsfree" ? "handsfree" : "walkie";
  } catch {
    return "walkie";
  }
};

// duplex: hands-free on the listening service, where talking over a lead interrupts them.
function statusText(status, handsFree, duplex, name) {
  if (status === "listening") return handsFree ? "Listening — just talk. Tap the mic to stop." : "Listening — it sends when you stop talking";
  if (status === "thinking") return `${name} is thinking…`;
  if (status === "speaking") return duplex ? `${name} is talking — talk to cut in` : `${name} is talking — tap the mic to cut in`;
  return handsFree ? "Hands-free — tap the mic to start" : `Tap the mic and talk to ${name}`;
}

const VIEW_LABEL = {
  today: "Today", pulse: "Market Pulse", news: "News Intel", calendar: "Calendar", "lab-algo": "Algo Lab", "lab-bots": "Bots",
  "lab-thesis": "Thesis Lab", "library-journal": "Jack's Journal", "library-theses": "Thesis Archive",
   "library-scoreboard": "Scoreboard", alerts: "Price alerts", notes: "Desk notes", settings: "Settings",
};

/** A short line for what a lead just did in the app, shown under their reply. */
export function actionLabel(a) {
  switch (a.action) {
    case "view": return `Opened ${VIEW_LABEL[a.view] || a.view}${a.side === "full" ? " full screen" : a.side ? ` on the ${a.side}` : ""}`;
    case "scroll": return a.section ? `Scrolled to ${a.section}` : "";
    case "instrument": return `Lab focus: ${a.symbol}`;
    case "thesis": return "Opened a saved thesis";
    case "alert": return `Alert armed: ${a.symbol} ${a.level}`;
    case "note": return "Pinned to the desk note";
    case "refresh": return "Refreshing the desk";
    case "build": return `Building a thesis${a.symbol ? ` on ${a.symbol}` : ""}`;
    case "theme": return `${THEMES.find((t) => t.id === a.mode)?.label || "Dark"} theme`;
    case "handoff": return `Over to ${PERSONAS[a.lead]?.name || a.lead}`;
    default: return "";
  }
}

let nextId = 1;

export default function DeskTalk({ auth, getSnapshot, terms = [], onAction, theme = "dark" }) {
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
  // One conversation for the whole desk. Each reply carries who said it (`by`), so a lead you're put
  // through to has heard everything so far.
  const [turns, setTurns] = useState([]);
  const [status, setStatus] = useState("idle");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState(null);
  const [hint, setHint] = useState(null);
  const [draft, setDraft] = useState("");
  const [setup, setSetup] = useState(null);
  const [speak, setSpeak] = useState(() => stored("overwatch:talk:speak", true));
  // Walkie-talkie unless you've switched this device to hands-free: a mic that stays open is a choice
  // for somewhere private, never the default.
  const [mode, setMode] = useState(storedMode);
  // "hidden": nothing on screen. "bar": the slim live bar. "panel": the whole conversation.
  const [view, setView] = useState("hidden");
  // The panel opened up to read back through a long conversation. Stays as you left it until you reload.
  const [big, setBig] = useState(false);
  // Voice check: what this device actually reports, so a silent desk can be diagnosed from a screenshot.
  const [checkOpen, setCheckOpen] = useState(false);
  // Off the record: the desk still knows you, but keeps nothing from what's said while this is on.
  const [offRecord, setOffRecord] = useState(false);
  const offRecordRef = useRef(false);
  offRecordRef.current = offRecord;
  const [voiceError, setVoiceError] = useState(null);
  const [lastTurn, setLastTurn] = useState(null);

  // The computer's microphones, the one in use, and how loud it is (drawn straight to the meter).
  const [mics, setMics] = useState([]);
  const [micName, setMicName] = useState("");
  const levelRef = useRef(null);
  useEffect(() => {
    if (view === "panel") listMics().then(setMics);
  }, [view, micName, status]);

  const cloudListening = Boolean(setup?.stt);
  const handsFree = mode === "handsfree";
  const duplex = handsFree && cloudListening;
  const voiceSource = setup?.tts ? setup.voices?.[lead] || "none" : "none";
  const cloudVoice = voiceSource !== "none";
  const name = PERSONAS[lead].name;

  // Everything an async callback (a listener event, a stream) reads goes through a ref, so a
  // hands-free utterance sent minutes after listening began still sees the current conversation.
  const leadRef = useRef(lead);
  leadRef.current = lead;
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const cloudVoiceRef = useRef(cloudVoice);
  cloudVoiceRef.current = cloudVoice;
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const cloudListeningRef = useRef(cloudListening);
  cloudListeningRef.current = cloudListening;
  const viewRef = useRef("hidden");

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
  // Hands-free is running: the mic reopens for your next turn until you stop it, end the
  // conversation, switch to walkie-talkie, or go quiet for a few minutes.
  const autoListen = useRef(false);
  const reopenTimer = useRef(null);
  const startRef = useRef(null);
  // Bumped whenever a listener is started or stopped here, so a closed listener's late events
  // (the browser's recognition reports its end after it's been aborted) can't touch the next one.
  const listenSession = useRef(0);
  const transcriptRef = useRef(null);
  const atEnd = useRef(true); // following the newest line, until you scroll up to read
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

  // The conversation went quiet or ended: the server updates its notes about you, if there's anything new.
  // Also on opening the app, for a conversation that ended by closing it.
  const learnTimer = useRef(null);
  const learn = useCallback((wait = 0) => {
    clearTimeout(learnTimer.current);
    learnTimer.current = setTimeout(() => deskMemory(getToken, "learn", {}).catch(() => { /* kept for next time */ }), wait);
  }, [getToken]);
  useEffect(() => {
    if (setup?.chat) learn();
  }, [setup, learn]);

  const settle = useCallback(() => {
    if (speaker.current?.busy() || streamOpen.current) return;
    // A hand-off waits until the lead has finished their line ("Here's Mike."), then the next lead
    // takes the conversation and speaks first.
    const h = pendingHandoff.current;
    if (h) {
      pendingHandoff.current = null;
      pendingQuestion.current = { text: h.question, from: leadRef.current };
      setLead(h.lead);
      // Hands-free reopens the mic once they've finished.
      setStatus("thinking");
      return;
    }
    if (listener.current) {
      setStatus("listening");
      return;
    }
    // Hands-free: your turn again. On the device's recognition the mic was closed while the lead
    // talked (it would hear them as you); now it reopens.
    if (autoListen.current && viewRef.current !== "hidden") {
      setStatus("listening");
      clearTimeout(reopenTimer.current);
      reopenTimer.current = setTimeout(() => {
        if (autoListen.current && !listener.current && !streamOpen.current && !speaker.current?.busy() && viewRef.current !== "hidden") {
          startRef.current?.(cloudListeningRef.current ? "duplex" : "turn");
        }
      }, REOPEN_DELAY_MS);
      return;
    }
    setStatus("idle");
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
    idleTimer.current = null;
    clearTimeout(reopenTimer.current);
    listenSession.current += 1;
    if (listener.current) micChime(false);
    listener.current?.close();
    listener.current = null;
    setInterim("");
  }, [micChime]);

  const hush = useCallback(() => {
    autoListen.current = false;
    speaker.current?.stop();
    stopListening();
    if (streamOpen.current) ignoreReply.current = true;
    pendingHandoff.current = null;
    setStatus("idle");
  }, [stopListening]);
  useEffect(() => {
    // Switching apps or tabs doesn't end hands-free. Leaving the page does, so the browser asks first.
    const ask = (e) => autoListen.current && HANDS_FREE_IDLE_MS > 2e5 && e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => {
      window.removeEventListener("beforeunload", ask);
      hush();
    };
  }, [hush]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) atEnd.current = true;
    else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [turns, interim, view, big]);

  function interrupt() {
    const wasSpeaking = speaker.current?.busy() ?? false;
    speaker.current?.stop();
    pendingHandoff.current = null;
    if (streamOpen.current || wasSpeaking) {
      ignoreReply.current = true;
      pendingInterrupt.current = speaker.current?.lastHeard || "(nothing yet)";
    }
  }

  async function send(text, forLead = leadRef.current, handoff) {
    const clean = text.trim();
    if (!(clean || handoff) || !signedIn) return;
    learn(LEARN_AFTER_MS);
    setError(null);
    setHint(null);
    // Only an open mic on the listening service (echo-cancelled) may keep listening while a lead
    // answers; any other mic would hear the lead as you.
    if (listener.current && !(handsFreeRef.current && cloudListeningRef.current)) stopListening();
    // The history the lead sees is the whole of each reply, including any part you cut off.
    const history = turnsRef.current.slice(-40).map((t) => ({ role: t.role === "trader" ? "user" : "assistant", by: t.by, text: `${t.text}${t.unheard}` }));
    atEnd.current = true; // you said something: back to the newest line
    const replyId = nextId++;
    const asked = handoff ? [] : [{ id: nextId++, role: "trader", text: clean, unheard: "" }];
    setTurns((t) => [...t, ...asked, { id: replyId, role: "lead", by: forLead, text: "", unheard: "", acts: [] }]);
    setStatus("thinking");
    ignoreReply.current = false;
    if (speaker.current) speaker.current.lastHeard = "";
    const interruptedAfter = pendingInterrupt.current || undefined;
    pendingInterrupt.current = null;

    const update = (fn) => setTurns((t) => t.map((x) => (x.id === replyId ? fn(x) : x)));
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
        body: JSON.stringify({ lead: forLead, text: clean, handoff, offRecord: offRecordRef.current, history, context, interruptedAfter }),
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
              // On a phone the open conversation covers the page they asked to see.
              if ((event.action === "view" || event.action === "scroll") && window.innerWidth <= PHONE_MAX) setView("bar");
              try {
                actionRef.current?.({ ...event, by: forLead });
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
      setTurns((t) => t.filter((x) => x.id !== replyId || x.text || x.unheard || x.acts?.length));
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
    sendRef.current(q.text, lead, q.from);
  }, [lead]);

  // Hands-free goes quiet after a while with nobody talking. The clock restarts on your words
  // and keeps running while the mic reopens between turns. Walkie-talkie needs none: each turn
  // closes the mic.
  function clearIdle() {
    clearTimeout(idleTimer.current);
    idleTimer.current = null;
  }
  function resetIdle() {
    if (!handsFreeRef.current) return;
    clearIdle();
    const check = () => {
      idleTimer.current = null;
      if (!autoListen.current) return;
      if (streamOpen.current || speaker.current?.busy()) {
        idleTimer.current = setTimeout(check, 30000);
        return;
      }
      autoListen.current = false;
      stopListening();
      setStatus("idle");
      setHint("Hands-free stopped: nobody was talking. Tap the mic to pick it back up.");
    };
    idleTimer.current = setTimeout(check, HANDS_FREE_IDLE_MS);
  }

  /*
   * kind:
   *   "walkie"  one turn: listen until you stop talking, then send (a tap sends sooner)
   *   "duplex"  hands-free on the listening service: an open mic; each pause sends, and talking over
   *             a lead interrupts them
   *   "turn"    hands-free on the device's recognition: one turn at a time, reopened after each reply
   *             (settle) and after a silence that ended without words
   */
  async function startListening(kind) {
    let pushFallback = false;
    const continuous = kind === "duplex";
    const startedAt = Date.now();
    listenSession.current += 1;
    const session = listenSession.current;
    const current = () => session === listenSession.current;
    setError(null);
    setHint(null);
    speaker.current?.unlock();
    unlockEarcons();
    pushBuffer.current = [];
    const events = {
      onInterim: (text) => {
        if (!current()) return;
        setInterim(text);
        if (text) {
          resetIdle();
          setHint(null);
        }
        // Talking over the lead interrupts (two words, so a cough doesn't).
        if (continuous && !pushFallback && text.split(/\s+/).filter(Boolean).length >= 2 && (speaker.current?.busy() || streamOpen.current) && !ignoreReply.current) {
          interrupt();
          setStatus("listening");
        }
      },
      onUtterance: (text) => {
        if (!current()) return;
        resetIdle();
        if (continuous && !pushFallback) {
          if (speaker.current?.busy() || streamOpen.current) interrupt();
          sendRef.current(text);
          return;
        }
        pushBuffer.current.push(text);
        // Walkie-talkie on the listening service: your pause ends the turn, just as the device's
        // own recognition stops when you do.
        if (!pushFallback && listener.current?.stop) listener.current.stop();
      },
      onSilent: (label) => current() && setHint(`Can't hear you on ${label || "your microphone"}. Tap here to pick another.`),
      onLevel: (n) => {
        if (levelRef.current) levelRef.current.value = n;
      },
      onMic: setMicName,
      onError: (message, dropped) => {
        // Hands-free reconnects by itself once the drop closes the listener.
        if (!current() || (dropped && continuous)) return;
        setError(message);
        // A mic that failed shouldn't keep trying to reopen.
        autoListen.current = false;
      },
      onClose: () => {
        if (!current()) return;
        listener.current = null;
        setInterim("");
        if (continuous && !pushFallback) {
          micChime(false);
          // The listening service dropped while hands-free was running: settle() reconnects.
          if (autoListen.current && !streamOpen.current && !speaker.current?.busy()) settle();
          else setStatus((s) => (s === "listening" ? "idle" : s));
          return;
        }
        const text = pushBuffer.current.join(" ").trim();
        pushBuffer.current = [];
        if (text) {
          micChime(false);
          sendRef.current(text);
          return;
        }
        // Hands-free on the device's recognition: a silence that ended without words just means
        // listen again (quietly — no chime). One that ended at once is a mic that isn't working.
        if (kind === "turn" && autoListen.current && Date.now() - startedAt > 1500) {
          clearTimeout(reopenTimer.current);
          reopenTimer.current = setTimeout(() => {
            if (autoListen.current && !listener.current && !streamOpen.current && !speaker.current?.busy()) startRef.current?.("turn");
          }, 150);
          return;
        }
        if (kind === "turn" && autoListen.current) {
          autoListen.current = false;
          setHint("Hands-free couldn't keep the mic open on this device. Tap the mic for each turn instead.");
        }
        // Say so when a turn heard nothing; closing without a word looks like a broken button.
        if (kind === "walkie") setHint("I didn't hear anything. Check your microphone.");
        micChime(false);
        setStatus((s) => (s === "listening" ? "idle" : s));
      },
    };
    // Walkie-talkie is patient with a slow talker; hands-free answers quicker.
    const l = cloudListening
      ? new DeepgramListener({ events, getToken, terms: termsRef.current, pauseMs: kind === "walkie" ? 1000 : undefined })
      : new BrowserListener({ events });
    listener.current = l;
    setStatus("listening");
    // Hands-free always has the quiet-minutes clock running (it keeps its time across restarts).
    if (kind !== "walkie" && !idleTimer.current) resetIdle();
    try {
      await l.start();
      // A quiet reopen keeps the mic "on" without a second chime; a tap that already stopped it, none.
      if (current()) micChime(true);
    } catch (err) {
      l.close();
      // Stopped, or started again, while this one was still opening.
      if (!current()) return;
      const blocked = err.name === "NotAllowedError";
      // Fall back to the browser's own recognition, one turn at a time. It needs the microphone too.
      if (cloudListening && !blocked && browserRecognitionAvailable()) {
        const fallback = new BrowserListener({ events: { ...events, onUtterance: (t) => pushBuffer.current.push(t) } });
        pushFallback = true;
        // Hands-free carries on a turn at a time, through silences too.
        if (continuous) kind = "turn";
        listener.current = fallback;
        try {
          await fallback.start();
          if (!current()) return;
          micChime(true);
          setHint(`${err.mic ? "Couldn't open the microphone" : "Couldn't reach the listening service"}. Using this device's own for now.`);
          return;
        } catch {
          // fall through
        }
      }
      if (!current()) return;
      listener.current = null;
      autoListen.current = false;
      setStatus("idle");
      setError(blocked ? "Microphone access is blocked. Allow it in your browser settings, or type below." : err.message);
    }
  }
  startRef.current = startListening;

  // The mic, from anywhere: the nav button, the header, the bar, the panel.
  function onMic() {
    if (!signedIn || (setup && !setup.chat)) {
      setView("panel");
      return;
    }
    if (view === "hidden") setView("bar");
    if (handsFree) {
      // Running (listening, or about to reopen): the tap turns the mic off.
      if (listener.current || (autoListen.current && status === "listening")) {
        autoListen.current = false;
        interrupt();
        stopListening();
        setStatus("idle");
        return;
      }
      autoListen.current = true;
      resetIdle();
      if (status === "speaking" || status === "thinking") interrupt();
      startListening(cloudListening ? "duplex" : "turn");
      return;
    }
    if (status === "listening") {
      listener.current?.finish();
      return;
    }
    if (status === "speaking" || status === "thinking") interrupt();
    startListening("walkie");
  }

  // The walkie-talkie / hands-free switch. It's a tap, so turning hands-free on can open the mic
  // right away; turning it off closes the mic at once.
  function chooseMode(next) {
    if (next === mode) return;
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // storage blocked: the choice lasts this visit
    }
    handsFreeRef.current = next === "handsfree";
    setHint(null);
    if (next === "walkie") {
      autoListen.current = false;
      clearIdle();
      if (listener.current || status === "listening") {
        stopListening();
        setStatus((s) => (s === "listening" ? "idle" : s));
      }
      return;
    }
    if (!signedIn || (setup && !setup.chat)) return;
    autoListen.current = true;
    if (listener.current) stopListening();
    resetIdle();
    // On the device's recognition the mic waits for the lead to finish (settle reopens it); on the
    // listening service it opens now, so you can cut in.
    if (!cloudListening && (status === "speaking" || status === "thinking")) return;
    startListening(cloudListening ? "duplex" : "turn");
  }

  /** Use this microphone ("" goes back to automatic), starting now if the mic is open. */
  function pickMic(id) {
    savedMic(id);
    setHint(null);
    const open = Boolean(listener.current);
    stopListening();
    releaseMic();
    setMicName("");
    if (open) startListening(!handsFree ? "walkie" : cloudListening ? "duplex" : "turn");
  }

  // A question sent from elsewhere on the desk (a tapped level). It goes to Jack, and like a typed
  // one it runs inside a tap, so it can switch audio on.
  function ask(text, { talk = false } = {}) {
    if (!signedIn || (setup && !setup.chat)) {
      setView("panel");
      return;
    }
    speaker.current?.unlock();
    unlockEarcons();
    if (view === "hidden") setView("bar");
    if (status === "speaking" || status === "thinking") interrupt();
    if (talk && handsFree) {
      autoListen.current = true;
      resetIdle();
      // On the device's own recognition the mic opens once Jack has finished (settle).
      if (cloudListening && !listener.current) startListening("duplex");
    }
    if (lead === DEFAULT_LEAD) send(text);
    else {
      pendingQuestion.current = { text };
      setLead(DEFAULT_LEAD);
    }
  }
  const askRef = useRef(ask);
  askRef.current = ask;
  const micRef = useRef(onMic);
  micRef.current = onMic;

  useEffect(() => talkStore.register({ mic: () => micRef.current(), open: () => setView("panel"), ask: (t, o) => askRef.current(t, o), hush }), [hush]);
  useEffect(() => {
    talkStore.set({ status, lead, leadName: name, live: view !== "hidden", ready: true, handsFree, cloudVoice: Boolean(setup?.tts && (setup.voices?.jack || "none") !== "none") });
  }, [status, lead, name, view, handsFree, setup]);
  viewRef.current = view;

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
        if (big) setBig(false);
        else setView("bar");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [view, big]);

  function pickLead(id) {
    if (id === leadRef.current) return;
    // Keep listening if hands-free: the next thing you say goes to the new lead.
    speaker.current?.stop();
    if (streamOpen.current) ignoreReply.current = true;
    pendingInterrupt.current = null;
    pendingHandoff.current = null;
    setLead(id);
    setError(null);
    setStatus(listener.current ? "listening" : autoListen.current ? "listening" : "idle");
    // Hands-free on the device's recognition: the mic was closed for the old lead's reply; reopen it.
    if (autoListen.current && !listener.current) settle();
  }

  function end() {
    hush();
    learn();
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
    send(text);
  }

  if (view === "hidden" || typeof document === "undefined") return null;

  const voiceLabel = voiceSource === "own" ? `${name}'s own voice` : voiceSource === "auto" ? `${name}'s voice (auto-picked)` : voiceSource === "shared" ? "Shared desk voice" : "Device voice";
  const micSupported = cloudListening || browserRecognitionAvailable();
  const listening = status === "listening";
  const lastReply = [...turns].reverse().find((t) => t.role === "lead" && (t.text || t.acts?.length));
  const barLabel = listening ? (interim || "Listening…") : status === "thinking" ? `${name} is thinking…` : status === "speaking" ? `${name} is talking` : name;
  const barSub = error || hint || (!listening && lastReply ? lastReply.text || lastReply.acts?.at(-1) : "") || (status === "idle" ? statusText("idle", handsFree, duplex, name) : "");
  const MicGlyph = listening && handsFree ? MicOff : listening ? Square : Mic;
  const modeNote = handsFree ? "The mic stays open between replies. Best in private." : "The mic closes when you stop talking. Good in public.";

  const layer = (
    <div className={`talk-layer${themeClass(theme)}`} data-view={view} data-big={big || undefined}>
      {view === "bar" ? (
        <div className="talk-bar" data-state={status} role="region" aria-label="Talk to the desk">
          <button type="button" className="talk-bar-main" onClick={() => setView("panel")} aria-label="Open the conversation">
            <span className="talk-bar-mark" style={{ "--lead": PERSONAS[lead].color }} aria-hidden="true">{PERSONAS[lead].mark}</span>
            <span className="talk-bar-text">
              <strong>{barLabel}</strong>
              {barSub && <span className={`talk-bar-last${error ? " is-error" : ""}${error || hint ? " is-note" : ""}`}>{barSub}</span>}
            </span>
          </button>
          <button
            type="button"
            className="talk-bar-mode"
            aria-pressed={handsFree}
            onClick={() => chooseMode(handsFree ? "walkie" : "handsfree")}
            title={handsFree ? "Hands-free is on — tap for walkie-talkie" : "Walkie-talkie — tap for hands-free"}
          >
            <span className="talk-bar-mode-dot" aria-hidden="true" />
            Hands-free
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
            <Mic size={16} className="talk-head-icon" />
            <span className="disp talk-title">TALK TO THE DESK</span>
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => setBig(!big)} aria-pressed={big} aria-label="Expand the conversation" title={big ? "Shrink (Esc)" : "Expand"}>{big ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setView("bar")} aria-label="Minimize the conversation" title="Minimize"><ChevronDown size={16} /></button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={end} aria-label="End conversation"><X size={15} /></button>
          </div>

          {/* Everything under the header scrolls as one when a short screen can't fit it, so the
              header's minimise and end buttons never leave view. */}
          <div className="talk-body">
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
                    <span className="lead-mark" aria-hidden="true" style={{ width: 18, height: 18, fontSize: 8, background: PERSONAS[id].color }}>{PERSONAS[id].mark}</span>
                    {PERSONAS[id].name}
                    {id === DEFAULT_LEAD && <span className="talk-lead-tag">head trader</span>}
                  </button>
                ))}
              </div>

              <div className="talk-transcript" ref={transcriptRef} onScroll={(e) => { const t = e.currentTarget; atEnd.current = t.scrollHeight - t.scrollTop - t.clientHeight < 40; }} aria-live="polite">
                {!turns.length && !interim && (
                  <div className="talk-hint">
                    {lead === DEFAULT_LEAD
                      ? "Ask Jack where the desk stands — or tell him what to open: \"show me the calendar\", \"switch the Lab to Nvidia\", \"arm an alert on SPY at 600\"."
                      : `Ask ${name} how they'd read today's board, or have them open anything on the desk.`}
                  </div>
                )}
                {turns.map((t) => (
                  <div key={t.id} className={`talk-turn ${t.role}`}>
                    {t.role === "lead" && <span className="talk-who">{PERSONAS[t.by].name}</span>}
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
                <div className="talk-status">{micSupported ? statusText(status, handsFree, duplex, name) : "Voice input isn't available in this browser — type below."}</div>
              </div>

              {micSupported && (
                <div className="talk-mode">
                  <div className="talk-mode-seg" role="radiogroup" aria-label="How the mic works">
                    <button type="button" role="radio" aria-checked={!handsFree} className={!handsFree ? "on" : ""} onClick={() => chooseMode("walkie")}>
                      <Mic size={14} /> Walkie-talkie
                    </button>
                    <button type="button" role="radio" aria-checked={handsFree} className={handsFree ? "on" : ""} onClick={() => chooseMode("handsfree")}>
                      <Activity size={14} /> Hands-free
                    </button>
                  </div>
                  <div className="talk-mode-note">{modeNote}</div>
                  {cloudListening && mics.length > 0 && (
                    <label className="talk-mode-note talk-mics">
                      Microphone
                      <select className="bd-in" value={mics.some((m) => m.deviceId === savedMic()) ? savedMic() : ""} onChange={(e) => pickMic(e.target.value)}>
                        <option value="">Automatic{micName && ` (${micName})`}</option>
                        {mics.map((m) => <option key={m.deviceId} value={m.deviceId}>{m.label}</option>)}
                      </select>
                      <meter ref={levelRef} max={6000} aria-label="Microphone level" />
                    </label>
                  )}
                </div>
              )}

              <form className="talk-type" onSubmit={typed}>
                <input ref={inputRef} className="bd-in" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Or type to ${name}…`} aria-label={`Message ${name}`} maxLength={4000} enterKeyHint="send" />
                <button className="btn btn-sm" type="submit" disabled={!draft.trim()} aria-label="Send"><Send size={14} /></button>
              </form>

              <div className="talk-prefs">
                <label><input type="checkbox" checked={speak} onChange={(e) => { setSpeak(e.target.checked); store("overwatch:talk:speak", e.target.checked); if (!e.target.checked) speaker.current?.stop(); }} /> Speak replies</label>
                <span className="talk-voice">{voiceLabel}</span>
                {turns.length > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => { speaker.current?.stop(); if (streamOpen.current) ignoreReply.current = true; setTurns([]); learn(); }}>
                    <RotateCcw size={12} /> New conversation
                  </button>
                )}
              </div>

              <label className="talk-prefs"><input type="checkbox" checked={offRecord} onChange={(e) => setOffRecord(e.target.checked)} /> Off the record (nothing you say is remembered)</label>
              <button type="button" className="btn btn-ghost btn-sm talk-check-toggle" onClick={() => { setView("bar"); onAction?.({ action: "view", view: "memory" }); }}>Memory</button>
              <button type="button" className="btn btn-ghost btn-sm talk-check-toggle" aria-expanded={checkOpen} onClick={() => setCheckOpen((v) => !v)}>
                {checkOpen ? "Hide voice check" : "Voice check"}
              </button>
              {checkOpen && <VoiceCheck
                rows={[
                  ["Desk server", !setup ? "checking…" : setup.error ? setup.error : `Claude ${setup.chat ? "on" : "OFF"} · voices ${setup.tts ? "on" : "off"} · listening ${setup.stt ? "on" : "off"}`],
                  ["Listening", `${cloudListening ? "Deepgram" : browserRecognitionAvailable() ? "device recognition" : "not available"} · ${handsFree ? (duplex ? "hands-free" : "hands-free, turn by turn") : "walkie-talkie"}`],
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
      <button type="button" className="btn btn-sm" onClick={onTest}><Mic size={13} /> Test voice</button>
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
    <button type="button" className="bd-bnav-talk" data-state={s.status} data-handsfree={s.handsFree ? "on" : undefined} aria-pressed={s.status === "listening"} aria-label={`${live ? `${s.leadName}: ${s.status}` : `Talk to ${s.leadName}`}${s.handsFree ? " (hands-free)" : ""}`} onClick={() => talkStore.mic()}>
      <Mic size={26} />
    </button>
  );
}

/** The desktop header's Talk button: the same one tap, with words on it. */
export function HeaderTalkButton() {
  const s = useTalkState();
  const label = s.status === "listening" ? (s.handsFree ? "Hands-free · listening" : "Listening…") : s.status === "thinking" ? `${s.leadName} is thinking` : s.status === "speaking" ? `${s.leadName} is talking` : `Talk to ${s.leadName}`;
  return (
    <button type="button" className="btn talk-cta" data-state={s.status} data-handsfree={s.handsFree ? "on" : undefined} aria-pressed={s.status === "listening"} onClick={() => talkStore.mic()} title="Talk to the desk — ask, or tell it what to open">
      <Mic size={15} />
      {label}
    </button>
  );
}

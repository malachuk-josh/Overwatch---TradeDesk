// How the desk hears you. Ported from Barnabas's voice client:
//   DeepgramListener  streaming speech-to-text with the trade's vocabulary boosted: one turn at a
//                     time (walkie-talkie) or an open mic, with the echo cancellation that lets you
//                     talk over a lead to interrupt (hands-free).
//   BrowserListener   the browser's own recognition: one turn at a time, ending when you stop talking.

/** How long a pause ends your turn, in ms. Short feels quick; long is patient with a slow talker. */
export const DEFAULT_PAUSE_MS = 700;

/*
 * Keeping the microphone between conversations. iPhones ask for permission again whenever a page
 * re-opens the mic after letting go of it, so after a turn the stream is held (tracks disabled,
 * nothing captured or sent) for MIC_HOLD_MS and reused without a prompt. It's released after that
 * quiet time, or as soon as you leave the app.
 */
export const MIC_HOLD_MS = 20 * 60 * 1000;
let heldMic = null;
let micTimer = null;
let watchingMic = false;

const micLive = (s) => s.getAudioTracks().some((t) => t.readyState === "live");

/**
 * What the page tells an iPhone it's doing with sound (navigator.audioSession, Safari 16.4+; nothing
 * elsewhere). "playback" gets the leads' voices past the silent switch, but Safari refuses the
 * microphone to a page that claims it, so it must be "play-and-record" before the mic is asked for,
 * and stay that way while one is open or held.
 */
let lastMic = null;
export function setAudioSession(type) {
  try {
    if (navigator.audioSession) navigator.audioSession.type = lastMic && micLive(lastMic) ? "play-and-record" : type;
  } catch {
    // an older Safari
  }
}

/**
 * Which microphone to use, on a computer with several. An id is the one you picked; "~" and an id is
 * the one the automatic search settled on; "" is automatic with nothing found yet.
 */
export function savedMic(id) {
  try {
    if (id !== undefined) localStorage.setItem("overwatch:mic", id);
    return localStorage.getItem("overwatch:mic") || "";
  } catch {
    return ""; // storage blocked: found again next time
  }
}

/** The computer's microphones, once it has let us see their names. iPhones choose their own. */
export async function listMics() {
  if (navigator.audioSession) return [];
  const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => null)) || [];
  // "default" and "communications" repeat a real one.
  return all.filter((d) => d.kind === "audioinput" && d.label && !/^(default|communications)$/.test(d.deviceId));
}
// Quieter than this (of 32767) is a room, or a mic nobody is near. Speech is ten times louder.
const QUIET = 500;
const peakOf = (samples) => samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0) * 32767;

export async function takeMic(constraints) {
  if (micTimer) clearTimeout(micTimer);
  micTimer = null;
  const held = heldMic;
  heldMic = null;
  if (held && micLive(held)) {
    held.getAudioTracks().forEach((t) => (t.enabled = true));
    return held;
  }
  return (lastMic = await navigator.mediaDevices.getUserMedia(constraints));
}

export function holdMic(stream) {
  if (!micLive(stream) || (typeof document !== "undefined" && document.hidden)) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }
  stream.getAudioTracks().forEach((t) => (t.enabled = false));
  if (heldMic && heldMic !== stream) heldMic.getTracks().forEach((t) => t.stop());
  heldMic = stream;
  if (micTimer) clearTimeout(micTimer);
  micTimer = setTimeout(releaseMic, MIC_HOLD_MS);
  if (!watchingMic && typeof window !== "undefined") {
    watchingMic = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) releaseMic();
    });
    window.addEventListener("pagehide", releaseMic);
  }
}

export function releaseMic() {
  if (micTimer) clearTimeout(micTimer);
  micTimer = null;
  heldMic?.getTracks().forEach((t) => t.stop());
  heldMic = null;
}

export function browserRecognitionAvailable() {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export class DeepgramListener {
  /** events: { onInterim(text), onUtterance(text), onError(message, dropped), onClose() } */
  constructor({ events, getToken, terms = [], pauseMs = DEFAULT_PAUSE_MS }) {
    this.events = events;
    this.getToken = getToken;
    this.terms = terms;
    this.pauseMs = pauseMs;
    this.ws = null;
    this.stream = null;
    this.ctx = null;
    this.processor = null;
    this.source = null;
    this.finals = [];
    this.interim = "";
    this.closed = false;
    this.spares = [];
  }

  flush() {
    const text = [...this.finals, this.interim].join(" ").replace(/\s+/g, " ").trim();
    this.finals = [];
    this.interim = "";
    this.events.onInterim("");
    if (text) this.events.onUtterance(text);
  }

  async start() {
    setAudioSession("play-and-record");
    // Create and resume the audio context while still inside the tap: iPhones require it.
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.ctx.resume();
    const rate = this.ctx.sampleRate;
    const token = await this.getToken?.().catch(() => null);
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    // How far listening got, how loud the mic was and how many answers came back (never the words):
    // the server logs it, because from there a browser that can't hear looks like one nobody used.
    let step = "token";
    let peak = 0;
    let answers = 0;
    setTimeout(() => fetch(`/api/voice?op=mic&r=${step}.${rate}.${peak}.${answers}`, { headers }).catch(() => {}), 6000);
    // The server checks the terms.
    const tokenRes = await fetch(`/api/voice?op=stt-token&terms=${encodeURIComponent(this.terms.slice(0, 40))}`, { headers });
    if (!tokenRes.ok) throw new Error((await tokenRes.json().catch(() => ({}))).error || "Couldn't start listening.");
    const { token: grant, keyterms } = await tokenRes.json();

    // Echo cancellation keeps the desk from hearing itself, which is what makes interrupting work.
    step = "mic";
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      const saved = savedMic().replace("~", "");
      this.stream = await takeMic({ audio: saved ? { ...audio, deviceId: saved } : audio });
    } catch (err) {
      step += err.name.toLowerCase();
      err.mic = true;
      throw err;
    }
    // Stopped while the phone was asking about the microphone.
    if (this.closed) {
      holdMic(this.stream);
      throw new Error("Stopped.");
    }

    const pause = this.pauseMs;
    const q = new URLSearchParams({
      model: "nova-3",
      language: "en",
      smart_format: "true",
      interim_results: "true",
      endpointing: pause,
      // The backstop when no clear pause is detected; Deepgram's minimum is 1000 ms.
      utterance_end_ms: pause + 700,
      vad_events: "true",
      // Raw 16-bit PCM behaves the same on every browser, iPhone home-screen apps included.
      encoding: "linear16",
      sample_rate: rate,
      channels: "1",
    });
    for (const k of keyterms || []) q.append("keyterm", k);
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${q}`, ["bearer", grant]);
    this.ws = ws;
    step = "connect";

    ws.onmessage = (msg) => {
      let data;
      try {
        data = JSON.parse(String(msg.data));
      } catch {
        return;
      }
      if (data.type === "Results") {
        answers++;
        const text = data.channel?.alternatives?.[0]?.transcript || "";
        if (data.is_final) {
          if (text) this.finals.push(text);
          this.interim = "";
        } else {
          this.interim = text;
        }
        this.events.onInterim([...this.finals, this.interim].join(" ").trim());
        if (data.speech_final) this.flush();
      } else if (data.type === "UtteranceEnd") {
        this.flush();
      }
    };
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      const fail = () => reject(new Error("Couldn't connect to the listening service."));
      ws.onclose = (e) => {
        step += e.code;
        fail();
      };
      setTimeout(fail, 8000);
    });
    // Only once it's open: a refused connection rejects above, so the caller can fall back at once.
    ws.onerror = () => this.events.onError("Lost the connection to the listening service.", true);
    ws.onclose = () => {
      this.release();
      if (!this.closed) this.events.onClose();
    };

    step = "audio";
    if (this.ctx.state !== "running") await this.ctx.resume().catch(() => {});
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    // A muted or wrong microphone sends next to nothing, which would otherwise look like patient listening.
    let quiet = 0;
    this.processor.onaudioprocess = (e) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const input = e.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const v = Math.max(-1, Math.min(1, input[i]));
        pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
      }
      ws.send(pcm.buffer);
      step = "open";
      const now = peakOf(input);
      this.events.onLevel?.(now);
      peak = Math.max(peak, Math.round(now));
      if (now > QUIET) this.dropSpares();
      else this.trySpares(now);
      if (quiet < 0) return;
      quiet = peak > QUIET ? -1 : quiet + input.length / rate;
      if (quiet > 3) {
        quiet = -1;
        this.events.onSilent?.(this.stream?.getAudioTracks()[0]?.label);
        // A mic you picked is yours to change.
        if (/^(~|$)/.test(savedMic())) this.openSpares(audio);
      }
    };
    this.source.connect(this.processor);
    this.events.onMic?.(this.stream.getAudioTracks()[0]?.label);
    // A muted output keeps the processor running without playing the mic back.
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.processor.connect(mute);
    mute.connect(this.ctx.destination);
  }

  /**
   * Nothing heard yet: listen on the computer's other microphones too, and move to whichever one
   * hears you. Not on iPhones, where opening a second microphone silences the first.
   */
  async openSpares(audio) {
    // By name: mics on one sound card share a group, and the default's name ends with the real one's.
    const using = this.stream?.getAudioTracks()[0]?.label || "";
    for (const d of await listMics()) {
      // A loopback would hear the desk itself.
      if (using.endsWith(d.label) || /stereo mix|loopback|blackhole/i.test(d.label)) continue;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: d.deviceId } } }).catch(() => null);
      if (!stream) continue;
      if (this.closed || !this.ctx || !this.spares) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const source = this.ctx.createMediaStreamSource(stream);
      const meter = this.ctx.createAnalyser();
      source.connect(meter);
      this.spares.push({ stream, source, meter, d });
    }
  }

  trySpares(now) {
    for (const s of this.spares || []) {
      const samples = new Float32Array(s.meter.fftSize);
      s.meter.getFloatTimeDomainData(samples);
      const heard = peakOf(samples);
      if (heard < QUIET * 2 || heard < now * 4) continue;
      this.source.disconnect();
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = lastMic = s.stream;
      this.source = s.source;
      this.source.connect(this.processor);
      this.spares = this.spares.filter((x) => x !== s);
      this.dropSpares();
      savedMic(`~${s.d.deviceId}`);
      this.events.onMic?.(s.d.label);
      return;
    }
  }

  /** This microphone hears you: let the others go. */
  dropSpares() {
    this.spares?.forEach((s) => s.stream.getTracks().forEach((t) => t.stop()));
    this.spares = null;
  }

  /** Done talking (a tap): give the last words a moment to arrive, then deliver everything heard. */
  finish() {
    if (this.finishing) return;
    this.finishing = true;
    try {
      this.ws?.send(JSON.stringify({ type: "Finalize" }));
    } catch {
      // closed
    }
    setTimeout(() => {
      this.flush();
      this.stop();
    }, 700);
  }

  /** End the turn now and report it closed, the way the browser's recognition ends when you stop. */
  stop() {
    const wasClosed = this.closed;
    this.close();
    if (!wasClosed) this.events.onClose();
  }

  release() {
    this.dropSpares();
    this.processor?.disconnect();
    this.source?.disconnect();
    if (this.processor) this.processor.onaudioprocess = null;
    if (this.stream) holdMic(this.stream);
    this.ctx?.close().catch(() => {});
    this.processor = null;
    this.source = null;
    this.ctx = null;
    this.stream = null;
  }

  close() {
    this.closed = true;
    this.release();
    try {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "CloseStream" }));
      this.ws?.close();
    } catch {
      // already closed
    }
    this.ws = null;
  }
}

export class BrowserListener {
  constructor({ events }) {
    this.events = events;
    this.rec = null;
    this.finalText = "";
  }

  async start() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) throw new Error("This browser can't listen. Try Chrome or Edge, or type below.");
    setAudioSession("play-and-record");
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      this.events.onInterim(this.finalText + interim);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") this.events.onError("Microphone access is blocked. Allow it in your browser settings, or type below.");
      else if (e.error === "audio-capture") this.events.onError("No microphone found. Check your sound settings.");
      else if (e.error === "network") this.events.onError("Speech recognition isn't working here. Try Chrome or Edge.");
      else if (e.error !== "no-speech" && e.error !== "aborted") this.events.onError("I couldn't hear that. Try again.");
    };
    rec.onend = () => {
      this.events.onInterim("");
      const text = this.finalText.trim();
      this.finalText = "";
      this.rec = null;
      if (text) this.events.onUtterance(text);
      this.events.onClose();
    };
    this.rec = rec;
    rec.start();
  }

  finish() {
    this.rec?.stop();
  }

  close() {
    this.rec?.abort();
    this.rec = null;
  }
}

// The talk session's public face: a tiny store the rest of the app reads without re-rendering on
// every word. The session (DeskTalk.jsx) writes status here and registers its commands; the nav mic
// and the header button read status and call `mic()` straight from their tap, which is the one
// moment browsers allow the microphone and audio to start.
import { useSyncExternalStore } from "react";

// handsFree: the mic stays open between replies (the trader's choice; walkie-talkie otherwise).
let state = { status: "idle", lead: "jack", leadName: "Jack", live: false, ready: false, handsFree: false, cloudVoice: false };
const listeners = new Set();
let commands = {};

export const talkStore = {
  get: () => state,
  set(patch) {
    const next = { ...state, ...patch };
    if (Object.keys(next).every((k) => next[k] === state[k])) return;
    state = next;
    listeners.forEach((l) => l());
  },
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  register(cmds) {
    commands = cmds;
    return () => {
      if (commands === cmds) commands = {};
    };
  },
  /** Start or stop talking — call from the tap itself. */
  mic: () => commands.mic?.(),
  open: () => commands.open?.(),
  /** Put a question to Jack, as if it had been typed. `talk` carries on out loud: hands-free opens the mic too. */
  ask: (text, opts) => commands.ask?.(text, opts),
  /** Stop listening and talking (another voice is about to speak). */
  hush: () => commands.hush?.(),
};

export function useTalkState() {
  return useSyncExternalStore(talkStore.subscribe, talkStore.get, talkStore.get);
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { holdMic, releaseMic, setAudioSession, takeMic } from "../src/voice/listeners.js";

// Safari refuses the microphone to a page whose audio session isn't "auto" or "play-and-record".
function iphone() {
  const track = { readyState: "live", enabled: true, stop() { this.readyState = "ended"; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const nav = {
    audioSession: { type: "auto" },
    mediaDevices: {
      getUserMedia: async () => {
        if (!/^(auto|play-and-record)$/.test(nav.audioSession.type)) throw new Error("AudioSession category is not compatible with audio capture.");
        return stream;
      },
    },
  };
  vi.stubGlobal("navigator", nav);
  return nav;
}

afterEach(() => {
  releaseMic();
  vi.unstubAllGlobals();
});

describe("iPhone audio session", () => {
  it("lets the mic open after a voice was unlocked for playback", async () => {
    const nav = iphone();
    setAudioSession("playback");
    expect(nav.audioSession.type).toBe("playback");
    setAudioSession("play-and-record");
    await expect(takeMic({ audio: true })).resolves.toBeTruthy();
  });

  it("doesn't go back to playback while a mic is open or held", async () => {
    const nav = iphone();
    setAudioSession("play-and-record");
    const stream = await takeMic({ audio: true });
    setAudioSession("playback");
    expect(nav.audioSession.type).toBe("play-and-record");
    holdMic(stream);
    setAudioSession("playback");
    expect(nav.audioSession.type).toBe("play-and-record");
    releaseMic();
    setAudioSession("playback");
    expect(nav.audioSession.type).toBe("playback");
  });
});

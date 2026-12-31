import { afterEach, describe, expect, it, vi } from "vitest";
import { DeepgramListener } from "../src/voice/listeners.js";

// Walkie-talkie on the listening service ends a turn by itself when you stop talking (stop), or
// when you tap the mic (finish). Either way the turn must be reported closed exactly once — that
// report is what sends what you said.
function listener() {
  const events = { onInterim: vi.fn(), onUtterance: vi.fn(), onError: vi.fn(), onClose: vi.fn() };
  const l = new DeepgramListener({ events });
  l.ws = { readyState: 1, send: vi.fn(), close: vi.fn() };
  return { l, events };
}

describe("DeepgramListener turn endings", () => {
  afterEach(() => vi.useRealTimers());

  it("stop() closes the stream and reports the end once", () => {
    const { l, events } = listener();
    l.stop();
    l.stop();
    expect(events.onClose).toHaveBeenCalledTimes(1);
    expect(l.ws).toBeNull();
  });

  it("finish() delivers what was heard, then reports the end once", () => {
    vi.useFakeTimers();
    const { l, events } = listener();
    l.finals = ["show me", "the calendar"];
    l.finish();
    l.finish();
    vi.advanceTimersByTime(700);
    expect(events.onUtterance).toHaveBeenCalledWith("show me the calendar");
    expect(events.onClose).toHaveBeenCalledTimes(1);
  });

  it("an utterance that ends the turn inside finish() still reports one end", () => {
    vi.useFakeTimers();
    const { l, events } = listener();
    // The app's walkie-talkie handler stops the listener as soon as it has the words.
    events.onUtterance.mockImplementation(() => l.stop());
    l.interim = "arm an alert";
    l.finish();
    vi.advanceTimersByTime(700);
    expect(events.onUtterance).toHaveBeenCalledTimes(1);
    expect(events.onClose).toHaveBeenCalledTimes(1);
  });

  it("close() alone (the app hanging up) reports nothing", () => {
    const { l, events } = listener();
    l.close();
    expect(events.onClose).not.toHaveBeenCalled();
  });
});

describe("the browser's own recognition", () => {
  it("says what went wrong, and leaves plain silence to the caller", async () => {
    const { BrowserListener } = await import("../src/voice/listeners.js");
    const heard = [];
    let rec;
    vi.stubGlobal("window", { SpeechRecognition: class { constructor() { rec = this; } start() {} abort() {} } });
    const l = new BrowserListener({ events: { onInterim() {}, onUtterance() {}, onClose() {}, onError: (m) => heard.push(m) } });
    await l.start();
    for (const error of ["not-allowed", "audio-capture", "network", "no-speech"]) rec.onerror({ error });
    vi.unstubAllGlobals();
    expect(heard).toHaveLength(3);
    expect(heard[0]).toMatch(/blocked/);
    expect(heard[1]).toMatch(/No microphone/);
    expect(heard[2]).toMatch(/Chrome or Edge/);
  });
});

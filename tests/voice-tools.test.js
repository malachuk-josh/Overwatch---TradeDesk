import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async (req) => (req.headers.authorization === "Bearer good" ? "user_1" : null)),
  redisCmd: vi.fn(async () => null),
}));
vi.mock("../api/archive/_shared.js", async (importOriginal) => ({
  ...(await importOriginal()),
  consumeRateLimit: vi.fn(async () => true),
}));

const voice = await import("../api/voice.js");
const { runDeskTool, DESK_TOOLS, VIEWS } = await import("../api/_deskTools.js");
const handler = voice.default;

const context = {
  nav: {
    tab: "pulse",
    instrument: "SPY",
    instruments: [{ s: "SPY", n: "SPDR S&P 500 ETF" }, { s: "QQQ", n: "Invesco QQQ ETF" }, { s: "NVDA", n: "Nvidia" }],
    theses: [{ id: "t_42", date: "Dec 15", headline: "Liquidity tailwind" }],
  },
  board: [{ s: "SPY", px: 600, chg: 0.4 }, { s: "QQQ", px: 520, chg: 0.6 }],
};

const ok = (name, input, lead = "jack", ctx = context) => runDeskTool(name, input, { context: ctx, lead });

describe("desk tools: checked against the turn's snapshot", () => {
  it("opens every listed view and refuses anything else", () => {
    for (const view of Object.keys(VIEWS)) expect(ok("open_view", { view })).toMatchObject({ ok: true, action: { action: "view", view } });
    expect(ok("open_view", { view: "admin" }).ok).toBe(false);
  });

  it("scrolls to a section that's on screen, on the side it's on", () => {
    const nav = (sections) => ({ nav: { ...context.nav, sections } });
    const pulse = ["Session read", "Fear & Greed Index", "Internals regime"];
    expect(ok("scroll_page", { section: "the internals" }, "jack", nav(pulse)).action).toEqual({ action: "scroll", section: "Internals regime" });
    expect(ok("scroll_page", { section: "fear and greed" }, "jack", nav(pulse)).action.section).toBe("Fear & Greed Index");
    const split = nav({ left: pulse, right: ["Standings", "Notebooks"] });
    expect(ok("scroll_page", { section: "standings" }, "jack", split).action).toEqual({ action: "scroll", section: "Standings", side: "right" });
    expect(ok("scroll_page", { section: "standings", side: "left" }, "jack", split).ok).toBe(false);
    expect(ok("scroll_page", { section: "economic calendar" }, "jack", split).result).toContain("right: Standings, Notebooks");
    expect(ok("scroll_page", { to: "bottom", side: "right" }, "jack", split).action).toEqual({ action: "scroll", to: "bottom", side: "right" });
    expect(ok("scroll_page", { to: "sideways" }).ok).toBe(false);
    expect(ok("scroll_page", { section: "standings" }).ok).toBe(false);
    expect(ok("open_view", { view: "pulse", section: "internals regime" }).action).toEqual({ action: "view", view: "pulse", section: "internals regime" });
  });

  it("only switches to instruments the Lab actually has", () => {
    expect(ok("set_instrument", { symbol: "nvda" })).toMatchObject({ ok: true, action: { action: "instrument", symbol: "NVDA" } });
    const bad = ok("set_instrument", { symbol: "DOGE" });
    expect(bad.ok).toBe(false);
    expect(bad.result).toContain("SPY, QQQ, NVDA");
  });

  it("only opens theses that exist", () => {
    expect(ok("open_thesis", { id: "t_42" })).toMatchObject({ ok: true, action: { action: "thesis", id: "t_42" } });
    expect(ok("open_thesis", { id: "t_99" }).ok).toBe(false);
    expect(ok("open_brief", { id: "t_42" }).ok).toBe(false);
  });

  it("arms alerts in the instrument's own units, refusing the NQ-points-on-QQQ trap", () => {
    expect(ok("arm_alert", { symbol: "QQQ", level: 530, note: "breakout" })).toMatchObject({ ok: true, action: { action: "alert", symbol: "QQQ", level: 530, note: "breakout" } });
    expect(ok("arm_alert", { symbol: "QQQ", level: 530 }).result).toMatch(/above 530 \(live 520\)/);
    const units = ok("arm_alert", { symbol: "QQQ", level: 21450 });
    expect(units.ok).toBe(false);
    expect(units.result).toMatch(/far from QQQ's live price/);
    expect(ok("arm_alert", { symbol: "ZZZ", level: 10 }).ok).toBe(false);
    expect(ok("arm_alert", { symbol: "SPY", level: -1 }).ok).toBe(false);
  });

  it("refuses a build while generation is paused, and hands off only to someone else", () => {
    expect(ok("build_thesis", {})).toMatchObject({ ok: true, action: { action: "build" } });
    const paused = ok("build_thesis", {}, "jack", { ...context, nav: { ...context.nav, thesisBlocked: "Market feed is stale" } });
    expect(paused).toMatchObject({ ok: false });
    expect(paused.result).toMatch(/Market feed is stale/);
    expect(ok("hand_off", { lead: "mike", question: "Is consensus wrong?" })).toMatchObject({ ok: true, action: { action: "handoff", lead: "mike", question: "Is consensus wrong?" } });
    expect(ok("hand_off", { lead: "jack" }, "jack").ok).toBe(false);
  });

  it("trims pinned notes and refuses empty ones", () => {
    expect(ok("pin_note", { text: "  Watch   the 10-year  " })).toMatchObject({ ok: true, action: { action: "note", text: "Watch the 10-year" } });
    expect(ok("pin_note", { text: "   " }).ok).toBe(false);
  });

  it("every tool has a schema the API will accept", () => {
    for (const t of DESK_TOOLS) {
      expect(t.name).toMatch(/^[a-z_]{1,64}$/);
      expect(t.input_schema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(20);
    }
  });
});

/* ----------------------------- the tool loop ------------------------------ */

function req(body) {
  return { method: "POST", url: "/api/voice?op=chat", query: { op: "chat" }, body, headers: { authorization: "Bearer good" }, on: () => {} };
}
function res() {
  const chunks = [];
  const headers = new Map();
  return {
    statusCode: 200, headersSent: false, writableEnded: false,
    setHeader(k, v) { headers.set(k.toLowerCase(), v); }, getHeader(k) { return headers.get(k.toLowerCase()); },
    flushHeaders() { this.headersSent = true; },
    write(c) { chunks.push(String(c)); return true; },
    end(c = "") { if (c) chunks.push(String(c)); this.writableEnded = true; },
    on() {},
    events() { return chunks.join("").split("\n").filter(Boolean).map((l) => JSON.parse(l)); },
  };
}

/** An Anthropic stream of blocks: { text } or { tool: { id, name, input } }, ending with `stop`. */
function sse(blocks, stop) {
  const frames = [{ type: "message_start", message: { id: "m" } }];
  blocks.forEach((b, index) => {
    if (b.text !== undefined) {
      frames.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      frames.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } });
    } else {
      frames.push({ type: "content_block_start", index, content_block: { type: "tool_use", id: b.tool.id, name: b.tool.name, input: {} } });
      // Split the JSON across deltas, as the API does.
      const json = JSON.stringify(b.tool.input);
      const mid = Math.floor(json.length / 2);
      frames.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: json.slice(0, mid) } });
      frames.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: json.slice(mid) } });
    }
    frames.push({ type: "content_block_stop", index });
  });
  frames.push({ type: "message_delta", delta: { stop_reason: stop } }, { type: "message_stop" });
  return new Response(frames.map((f) => `event: ${f.type}\ndata: ${JSON.stringify(f)}\n\n`).join(""), { status: 200 });
}

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "sk-test";
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("unexpected upstream call"); }));
});
afterEach(() => {
  for (const k of ["ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", ...Object.values(voice.VOICE_ENV)]) delete process.env[k];
  vi.unstubAllGlobals();
});

describe("a turn that works the app", () => {
  it("speaks, carries out the tool in the app, sends the result back, and finishes the reply", async () => {
    fetch
      .mockResolvedValueOnce(sse([{ text: "Pulling up the calendar." }, { tool: { id: "tu_1", name: "open_view", input: { view: "calendar" } } }], "tool_use"))
      .mockResolvedValueOnce(sse([{ text: "CPI is at eight thirty." }], "end_turn"));
    const r = res();
    await handler(req({ text: "show me the calendar", context }), r);

    const events = r.events();
    expect(events.find((e) => e.type === "action")).toEqual({ type: "action", action: "view", view: "calendar" });
    expect(events.filter((e) => e.type === "text").map((e) => e.text).join("")).toBe("Pulling up the calendar. CPI is at eight thirty.");
    // The action arrives before the second step's words.
    const actionAt = events.findIndex((e) => e.type === "action");
    expect(actionAt).toBeLessThan(events.findIndex((e) => e.text === "CPI is at eight thirty."));
    expect(events.at(-1)).toEqual({ type: "done", stopReason: "end_turn" });

    const first = JSON.parse(fetch.mock.calls[0][1].body);
    expect(first.tools.map((t) => t.name)).toContain("open_view");
    const second = JSON.parse(fetch.mock.calls[1][1].body);
    const [assistant, results] = second.messages.slice(-2);
    expect(assistant.role).toBe("assistant");
    expect(assistant.content).toEqual([
      { type: "text", text: "Pulling up the calendar." },
      { type: "tool_use", id: "tu_1", name: "open_view", input: { view: "calendar" } },
    ]);
    expect(results).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: "Opened Calendar." }] });
  });

  it("sends a refused call back as an error and does nothing in the app", async () => {
    fetch
      .mockResolvedValueOnce(sse([{ tool: { id: "tu_2", name: "open_thesis", input: { id: "made-up" } } }], "tool_use"))
      .mockResolvedValueOnce(sse([{ text: "I don't see that one saved." }], "end_turn"));
    const r = res();
    await handler(req({ text: "open Tuesday's thesis", context }), r);
    expect(r.events().some((e) => e.type === "action")).toBe(false);
    const second = JSON.parse(fetch.mock.calls[1][1].body);
    expect(second.messages.at(-1).content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_2", is_error: true });
  });

  it("ends the turn on a hand-off: the next lead picks it up in the app", async () => {
    fetch.mockResolvedValueOnce(sse([{ text: "Here's Mike." }, { tool: { id: "tu_3", name: "hand_off", input: { lead: "mike", question: "Is the crowd wrong?" } } }], "tool_use"));
    const r = res();
    await handler(req({ text: "let me talk to Mike", context }), r);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(r.events().find((e) => e.type === "action")).toEqual({ type: "action", action: "handoff", lead: "mike", question: "Is the crowd wrong?" });
  });

  it("stops after a bounded number of steps", async () => {
    fetch.mockImplementation(async () => sse([{ tool: { id: `tu_${Math.random()}`, name: "refresh_desk", input: {} } }], "tool_use"));
    const r = res();
    await handler(req({ text: "refresh forever", context }), r);
    expect(fetch).toHaveBeenCalledTimes(5);
    // The last step has to be an answer, not another tool.
    expect(fetch.mock.calls.map(([, o]) => JSON.parse(o.body).tool_choice?.type)).toEqual([undefined, undefined, undefined, undefined, "none"]);
    expect(r.events().at(-1).type).toBe("done");
  });
});

describe("auto-picked voices", () => {
  const lib = [
    { voice_id: "OldRaspy0001", name: "Gus", category: "premade", labels: { gender: "male", age: "old", description: "raspy" } },
    { voice_id: "DeepConf0002", name: "Brian", category: "premade", labels: { gender: "male", age: "middle aged", description: "deep confident" } },
    { voice_id: "Calm00000003", name: "Eric", category: "premade", labels: { gender: "male", age: "young", description: "calm casual" } },
    { voice_id: "Energy000004", name: "Will", category: "premade", labels: { gender: "male", age: "middle aged", description: "energetic upbeat" } },
    { voice_id: "Teach0000005", name: "Daniel", category: "premade", labels: { gender: "male", age: "middle aged", accent: "british", description: "educational" } },
    { voice_id: "MyClone00006", name: "Pastor Josh", category: "cloned", labels: { gender: "male", age: "old", description: "raspy wise" } },
    { voice_id: "Woman0000007", name: "Sarah", category: "premade", labels: { gender: "female", age: "young" } },
  ];

  it("gives every lead a distinct voice that fits, and never a clone", () => {
    const map = voice.pickLeadVoices(lib);
    expect(map).toEqual({ jack: "DeepConf0002", jesse: "OldRaspy0001", mike: "Calm00000003", ptj: "Energy000004", connors: "Teach0000005" });
    expect(Object.values(map)).not.toContain("MyClone00006");
  });

  it("gives Jack the voice the owner chose, and nobody else gets it", () => {
    const goodman = { voice_id: "XbmZFeVTM7a3KdhpUyBi", name: "Jack Goodman", category: "professional", labels: { gender: "male", age: "old", description: "raspy wise storytelling" } };
    const map = voice.pickLeadVoices([...lib, goodman]);
    expect(map.jack).toBe(goodman.voice_id);
    expect(map.jesse).toBe("OldRaspy0001");
    expect(new Set(Object.values(map)).size).toBe(5);
  });

  it("with only the API key set, status reports auto voices and speech uses them", async () => {
    process.env.ELEVENLABS_API_KEY = "el-key";
    fetch.mockImplementation(async (url) => {
      if (String(url).endsWith("/v1/voices")) return new Response(JSON.stringify({ voices: lib }), { status: 200 });
      return new Response(new Uint8Array([1, 2]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    });
    const s = res();
    await handler({ method: "GET", url: "/api/voice?op=status", query: { op: "status" }, headers: { authorization: "Bearer good" } }, s);
    const [status] = s.events();
    expect(status.voices).toEqual({ jack: "auto", jesse: "auto", mike: "auto", ptj: "auto", connors: "auto" });
    expect(JSON.stringify(status)).not.toMatch(/OldRaspy0001|el-key/);
    const t = res();
    await handler({ method: "POST", url: "/api/voice?op=tts", query: { op: "tts" }, body: { lead: "jesse", text: "Sit tight." }, headers: { authorization: "Bearer good" } }, t);
    expect(fetch.mock.calls.some(([url]) => String(url).includes("/text-to-speech/OldRaspy0001/"))).toBe(true);
  });
});

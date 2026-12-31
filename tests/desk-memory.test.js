import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny Redis: just the commands the desk's memory uses.
const db = vi.hoisted(() => new Map());
vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async (req) => (req.headers.authorization === "Bearer good" ? "u1" : null)),
  redisCmd: vi.fn(async ([cmd, key, ...a]) => {
    const list = () => db.get(key) || [];
    switch (cmd) {
      case "HVALS": return Object.values(db.get(key) || {});
      case "HSET": db.set(key, { ...db.get(key), [a[0]]: a[1] }); return 1;
      case "HDEL": { const h = { ...db.get(key) }; delete h[a[0]]; db.set(key, h); return 1; }
      case "RPUSH": db.set(key, [...list(), a[0]]); return 1;
      case "LRANGE": return list();
      case "LTRIM": { const from = +a[0]; const kept = from < 0 ? list().slice(from) : list().slice(from); if (kept.length) db.set(key, kept); else db.delete(key); return "OK"; }
      case "EXISTS": return db.has(key) ? 1 : 0;
      case "SET": if (a.includes("NX") && db.has(key)) return null; db.set(key, a[0]); return "OK";
      case "DEL": [key, ...a].forEach((k) => db.delete(k)); return 1;
      default: return null;
    }
  }),
}));
vi.mock("../api/archive/_shared.js", async (importOriginal) => ({ ...(await importOriginal()), consumeRateLimit: vi.fn(async () => true) }));

const m = await import("../api/_deskMemory.js");
const handler = (await import("../api/voice.js")).default;
const PARKED = "user:u1:memory:parked";
const long = "I mostly trade QQQ options in the morning and I never want to risk more than two hundred dollars on any one single trade.";

const answer = (out, stop = "end_turn") => ({ ok: true, json: async () => ({ model: "m", stop_reason: stop, content: [{ type: "text", text: JSON.stringify(out) }], usage: {} }) });
const sent = (i = 0) => JSON.parse(fetch.mock.calls[i][1].body);
const texts = async () => (await m.loadNotes("u1")).map((n) => n.text);
const call = async (op, body, extra = {}) => {
  let out = "";
  const res = { headers: {}, setHeader() {}, getHeader() {}, on() {}, flushHeaders() {}, write(t) { out += t; }, end(t = "") { out += t; this.writableEnded = true; } };
  await handler({ method: body ? "POST" : "GET", url: `/api/voice?op=${op}`, headers: { authorization: "Bearer good" }, body, ...extra }, res);
  return { status: res.statusCode, out };
};
const spoken = (...events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
const says = (text) => spoken({ type: "content_block_start", index: 0, content_block: { type: "text" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }, { type: "message_delta", delta: { stop_reason: "end_turn" } });

beforeEach(() => {
  db.clear();
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
  vi.stubGlobal("fetch", vi.fn());
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what the desk may keep", () => {
  it("refuses secrets and lets trading numbers through", () => {
    for (const bad of ["my password is hunter2", "PIN number 1234", "pin is 4821", "card 4111 1111 1111 1111", "4111111111111111", "123-45-6789", "account number 5512", `key sk-${"a1b2".repeat(6)}`]) expect(m.isSecret(bad), bad).toBe(true);
    for (const fine of ["Watches 5800 5850 5900 5950 on the S&P", "Expects a pin at 5850", "Risks $200 a trade", "Runs a $25,000 account"]) expect(m.isSecret(fine), fine).toBe(false);
  });

  it("asks exactly twenty questions with stable ids", () => {
    expect(m.QUESTIONS).toHaveLength(20);
    expect(m.QUESTIONS.map((q) => q.id)).toEqual(Array.from({ length: 20 }, (_, i) => `q${String(i + 1).padStart(2, "0")}`));
    expect(m.QUESTIONS.every((q) => m.TOPICS[q.topic])).toBe(true);
  });
});

describe("the Memory tab", () => {
  it("shows the questions, saves a typed answer, rewrites it and deletes it", async () => {
    let view = JSON.parse((await call("memory")).out);
    expect(view.questions).toHaveLength(20);
    expect(view.questions.every((q) => q.answer === "")).toBe(true);
    await call("memory-edit", { id: "q03", text: "Risks $200 a trade" });
    await call("memory-edit", { id: "q03", text: "Risks $300 a trade" });
    await call("memory-edit", { topic: "watching", text: "Follows Nvidia" });
    view = JSON.parse((await call("memory")).out);
    expect(view.questions[2].answer).toBe("Risks $300 a trade");
    expect(view.groups.find((g) => g.topic === "watching").notes[0].text).toBe("Follows Nvidia");
    expect(view.groups.find((g) => g.topic === "risk").notes).toEqual([]); // an answer isn't listed twice
    await call("memory-edit", { id: "q03" });
    expect(await texts()).toEqual(["Follows Nvidia"]);
    await call("memory-edit", { all: true });
    expect(await texts()).toEqual([]);
  });

  it("explains a refusal and needs a sign-in", async () => {
    const r = await call("memory-edit", { id: "q01", text: "my password is hunter2" });
    expect(r.status).toBe(400);
    expect(r.out).toMatch(/never keeps passwords/);
    expect((await call("memory-edit", { id: "nope", text: "x" })).status).toBe(400);
    expect((await call("memory", undefined, { headers: {} })).status).toBe(401);
  });

  it("caps notes but always has room for answers", async () => {
    for (let i = 0; i < m.MAX_NOTES; i++) await m.saveNote("u1", { topic: "about", text: `n${i}` }, []);
    expect((await call("memory-edit", { topic: "about", text: "one more" })).status).toBe(400);
    expect((await call("memory-edit", { id: "q20", text: "Ten years" })).status).toBe(200);
  });
});

describe("in conversation", () => {
  it("gives every lead the notes, and parks the turn for later", async () => {
    await m.saveNote("u1", { id: "q03", text: "Risks $200 a trade" }, []);
    fetch.mockResolvedValue(says("Got it."));
    await call("chat", { lead: "connors", text: long });
    const memory = sent().system[1].text;
    expect(memory).toContain("Risk per trade: Risks $200 a trade");
    expect(memory).toContain("[q04]");
    expect(memory).not.toContain("How much are you willing to lose on a single trade?");
    expect(JSON.parse(db.get(PARKED)[0])).toEqual({ said: long, lead: "connors", reply: "Got it." });
  });

  it("only offers Jack a question, and never in his first reply or off the record", async () => {
    const history = [{ role: "user", text: "hi" }, { role: "assistant", by: "jack", text: "Hey." }];
    const offered = async (body) => { fetch.mockClear(); fetch.mockResolvedValue(says("Ok.")); await call("chat", { text: "ok", ...body }); return sent().messages.at(-1).content.includes("Getting to know the trader"); };
    expect(await offered({ lead: "jack", history })).toBe(true);
    expect(await offered({ lead: "jack" })).toBe(false);
    expect(await offered({ lead: "mike", history })).toBe(false);
    expect(await offered({ lead: "jack", history, offRecord: true })).toBe(false);
  });

  it("keeps nothing off the record, even when asked to remember", async () => {
    fetch.mockResolvedValue(says("Sure."));
    await call("chat", { text: long, offRecord: true });
    expect(db.has(PARKED)).toBe(false);
    expect((await m.runMemoryTool("remember", { topic: "risk", text: "x y" }, { uid: "u1", offRecord: true })).ok).toBe(false);
    expect(await texts()).toEqual([]);
  });

  it("saves an answer under its question, and forgets on request", async () => {
    await m.runMemoryTool("remember", { topic: "about", question: "q01", text: "Trades options" }, { uid: "u1" });
    const [note] = await m.loadNotes("u1");
    expect(note).toMatchObject({ id: "q01", topic: "trading" });
    expect((await m.runMemoryTool("forget", { id: "q01" }, { uid: "u1" })).ok).toBe(true);
    expect((await m.runMemoryTool("forget", { id: "q01" }, { uid: "u1" })).ok).toBe(false);
  });

  it("moves on to another question each day and stops when all are answered", () => {
    expect(m.questionForToday([], 0).id).not.toBe(m.questionForToday([], 86400000).id);
    expect(m.questionForToday(m.QUESTIONS.map((q) => ({ id: q.id })))).toBe(null);
  });
});

describe("after the conversation", () => {
  it("makes one small Sonnet call, applies the changes and drops the words", async () => {
    const old = await m.saveNote("u1", { topic: "watching", text: "Follows Tesla" }, []);
    await m.saveNote("u1", { id: "q05", text: "Failed breakouts" }, []);
    await m.parkTurn("u1", { lead: "jack", said: long, reply: "Noted." });
    fetch.mockResolvedValue(answer({ save: [{ id: "q03", topic: "risk", text: "Risks at most $200 a trade" }, { id: "", topic: "habits", text: "my password is x" }, { id: "ghost", topic: "about", text: "made up" }], remove: [old.id, "q05"] }));
    expect(await m.learn("u1")).toBe(2);
    expect((await texts()).sort()).toEqual(["Failed breakouts", "Risks at most $200 a trade"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ model: "claude-sonnet-5-5", thinking: { type: "between_tools" }, output_config: { effort: "low" } });
    expect(db.has(PARKED)).toBe(false);
    expect(console.log.mock.calls.flat().join()).not.toMatch(/200|breakouts/);
  });

  it("makes no call when hardly anything was said, and waits", async () => {
    await m.parkTurn("u1", { lead: "jack", said: "where's the VIX", reply: "Sixteen." });
    expect(await m.learn("u1")).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(db.get(PARKED)).toHaveLength(1);
  });

  it("keeps the words when the call fails, and falls back if the model rejects the request", async () => {
    await m.parkTurn("u1", { lead: "jack", said: long, reply: "" });
    fetch.mockResolvedValue({ ok: false, status: 529, text: async () => "" });
    await expect(m.learn("u1")).rejects.toThrow();
    expect(db.get(PARKED)).toHaveLength(1);
    expect(db.has(`${PARKED}:lock`)).toBe(false);
    fetch.mockReset();
    fetch.mockResolvedValueOnce({ ok: false, status: 400, text: async () => "" }).mockResolvedValueOnce(answer({ save: [], remove: [] }));
    expect(await m.learn("u1")).toBe(0);
    expect(sent(1).model).toBe("claude-haiku-4-5");
    expect(sent(1).output_config.effort).toBeUndefined();
    expect(db.has(PARKED)).toBe(false);
  });
});

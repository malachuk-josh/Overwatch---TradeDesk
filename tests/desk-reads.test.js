import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonBody, request, response } from "./helpers/http.js";

const store = new Map(), hashes = new Map();
let owner = true;
vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async (req) => (req.headers.authorization === "Bearer good" ? "user_1" : null)),
  redisCmd: vi.fn(async ([cmd, ...a]) => {
    if (cmd === "GET") return store.get(a[0]) ?? null;
    if (cmd === "MGET") return a.map((k) => store.get(k) ?? null);
    if (cmd === "HVALS") return hashes.get(a[0]) || [];
    if (cmd === "ZRANGE") return ["letter-1"];
    return null;
  }),
}));
vi.mock("../api/archive/_shared.js", async (importOriginal) => ({ ...(await importOriginal()), consumeRateLimit: vi.fn(async () => true) }));
vi.mock("../api/_alpaca.js", async (importOriginal) => ({
  ...(await importOriginal()),
  account: () => ({ key: "k" }), keyNames: () => ({}),
  heldPrices: vi.fn(async () => ({ SPY_PUT: { last: 1 } })),
  livePrices: vi.fn(async () => ({ SPY: { last: 722 }, QQQ: { last: 661 } })),
  optionPrices: vi.fn(async () => ({ SPY_PUT: { last: 6, bid: 5.9, ask: 6.1 } })),
}));
vi.mock("../api/desk.js", async (importOriginal) => ({
  ...(await importOriginal()),
  fetchStockLevels: vi.fn(async (s) => (s === "NVDA" ? { symbol: "NVDA", pivot: 134 } : null)),
  fetchSectorRotation: vi.fn(async () => { throw new Error("down"); }),
  deskSnapshot: vi.fn(async () => ({
    market: { tickers: [{ symbol: "SPX", price: 7262, changePct: -0.95 }], sectors: [{ name: "Energy", changePct: 0.1 }], _meta: { quality: "live" } },
    news: { headlines: [{ title: "Oil jumps on Iran", url: "https://x", tickers: ["CL"] }, { title: "Apple slips", tickers: ["AAPL"] }], _meta: {} },
    points: { calendarGroups: { today: [{ event: "CPI" }], week: [{ event: "FOMC" }] }, internals: { putCall: 0.79 }, vix: { spot: 18 }, _meta: {} },
  })),
}));

const { emptyState, BOTS } = await import("../api/_paperLogic.js");
const { READ_TOOLS, eventsByDay, paperSection, runRead, scoreboard } = await import("../api/_deskReads.js");
const { CARD_HELP } = await import("../src/cardHelp.js");
const { buildInternals, internalsMath } = await import("../api/desk.js");
const { default: paper } = await import("../api/paper.js");
const voice = await import("../api/voice.js");

const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const noon = `${day}T17:00:00Z`;
const req = { headers: { authorization: "Bearer good" } };
const read = async (name, input) => {
  const r = await runRead(name, input, { req, uid: "user_1" });
  return { ok: r.ok, text: r.result, data: r.ok ? JSON.parse(r.result.split("\n").slice(1).join("\n")) : null };
};

beforeEach(() => {
  process.env.ARCHIVE_ADMIN_USER_ID = owner ? "user_1" : "someone";
  store.clear(); hashes.clear();
  const trade = (o) => ({ day, symbol: "SPY", strike: 722, expiry: "2027-01-05", qty: 10, left: 10, spot: 725, stop: 728, target: 715, risk: 2500, entry: 5, entryAt: noon, ...o });
  store.set("overwatch:paper:v1", JSON.stringify({
    ...emptyState(Date.now() - 86_400_000), checkedAt: Date.now(), spy: { start: 730, last: 722 },
    trades: [
      trade({ id: "1", bot: "mike", side: "long", contract: "SPY_CALL", status: "closed", exit: 4, exitAt: noon, how: "stop", pnl: -1000, r: -0.4, reason: "Crowd was too bearish." }),
      trade({ id: "2", bot: "jack", side: "short", contract: "SPY_PUT", status: "open", resting: true, reason: "Breadth is broken." }),
    ],
    days: { [day]: {
      jack: { at: Date.now(), action: "short", reason: "Breadth is broken." },
      connors: { at: Date.now(), action: "pass", reason: "No edge today." },
      swing: { at: Date.now(), action: "pass", reason: "Split desk.", views: [{ id: "connors", view: "short", symbol: "SPY", conviction: 3, case: "Volatility is rising." }] },
      scalperAlerts: true,
    } },
    notes: [{ at: Date.now(), bot: "scalper", text: "Had a short signal but didn't trade." }],
    notebooks: { connors: [{ day, text: "Testing RSI extremes." }] },
  }));
  hashes.set("overwatch:paper:alerts", [JSON.stringify({ id: "bot-jack-1", by: "jack", symbol: "SPY", level: 715, dir: "below", label: "Flush", armedAt: 1 })]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { owner = true; delete process.env.ARCHIVE_ADMIN_USER_ID; delete process.env.ANTHROPIC_API_KEY; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("the leads explain the cards", () => {
  it("says what VIX EQ is, and its sum matches the number on the card", async () => {
    for (const [structure, add] of [["contango", 2], ["flat", 4], ["backwardation", 6]]) {
      const vix3m = { contango: 19.8, flat: 17.7, backwardation: 15 }[structure];
      const { volDetail } = buildInternals({ vix: { price: 17.69 }, termStructure: { vix3m }, realizedVol: 20.6 });
      expect(volDetail.structure).toBe(structure);
      expect(volDetail.vixEq).toBeCloseTo(20.6 + add + 1.4, 5);
      expect(internalsMath(volDetail).vixEqNow).toContain(`20.6 realized + ${add} for ${structure} + 1.4 = ${volDetail.vixEq}. VIX minus EQ is ${volDetail.premium}`);
    }
    expect(internalsMath(undefined).vixEqNow).toBe("not available");
    const { data } = await read("read_market", { section: "internals" });
    expect(data.howWorkedOut.vixEq).toContain("20-day realized volatility");
  });
  it("reads the same words as the cards' info icons", async () => {
    const { data } = await read("read_market", { section: "cards" });
    expect(data.map((c) => c.text)).toEqual(Object.values(CARD_HELP));
    expect(data.find((c) => c.card === "Volatility regime").text).toContain("VIX EQ (the dashed needle)");
  });
});

describe("the leads read the paper desk", () => {
  it("gives the same standings the Bots tab shows, with live positions", async () => {
    const { data } = await read("read_paper_desk", { section: "overview" });
    const shown = response();
    await paper(request({ method: "POST", body: { op: "status" }, headers: { authorization: "Bearer good" } }), shown);
    const tab = jsonBody(shown).data;
    expect(data.standings.map((r) => [r.bot, r.totalProfit])).toEqual(tab.rows.map((r) => [r.name, r.pnl]));
    expect(data.standings).toHaveLength(Object.keys(BOTS).length);
    expect(data.openTrades).toEqual([expect.objectContaining({ bot: "Jack", contract: "SPY 722 put, expires 2027-01-05", priceNow: 6, openProfit: 1000, underlyingNow: 722, stop: 728, target: 715, stopRestingAtBroker: true })]);
    expect(data.closedToday).toEqual([expect.objectContaining({ bot: "Cousin Mike", profit: -1000, ended: "hit the plan's stop" })]);
    expect(data.profitByDay).toEqual({ [day]: { "Cousin Mike": -1000, Jack: 1000 } });
    expect(data.decisionsToday.map((d) => d.bot)).toEqual(["Jack", "Professor Lou", "Desk Swing Trader"]);
  });

  it("never calls Monday's events today's at the weekend", () => {
    const groups = { today: [{ date: "2027-01-04", event: "ISM" }], tomorrow: [{ date: "2027-01-05", event: "JOLTS" }], recent: [{ event: "CPI" }] };
    expect(Object.keys(eventsByDay(groups, "2027-01-02").ahead)).toEqual(["Monday 2027-01-04", "Tuesday 2027-01-05"]);
    expect(Object.keys(eventsByDay(groups, "2027-01-04").ahead)).toEqual(["Today 2027-01-04", "Tomorrow 2027-01-05"]);
  });

  it("gives ten days of everyone's decisions, the older ones without reasons", async () => {
    const state = { trades: [], days: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`2026-12-${i + 10}`, { jack: { action: "long", reason: "Why.", refused: "no fair price" } }])) };
    const days = await paperSection({ section: "decisions" }, { state, prices: {} });
    expect(Object.keys(days).sort()).toEqual(Object.keys(state.days).slice(2));
    expect(days["2026-12-12"]).toEqual(["Jack: long, not taken (no fair price)"]);
    expect(days["2026-12-21"][0]).toMatchObject({ decision: "long", reason: "Why." });
  });

  it("reads trades, stances, notebooks, the log and alerts, one bot at a time if asked", async () => {
    expect((await read("read_paper_desk", { section: "trades", status: "closed" })).data).toMatchObject({ matching: 1, won: 0, closedProfit: -1000 });
    expect((await read("read_paper_desk", { section: "trades", bot: "connors" })).data.newestFirst).toEqual([]);
    expect((await read("read_paper_desk", { section: "decisions", bot: "connors" })).data[day]).toEqual([expect.objectContaining({ decision: "pass", reason: "No edge today." })]);
    expect((await read("read_paper_desk", { section: "decisions", bot: "swing" })).data[day][0].views[0]).toMatchObject({ lead: "Professor Lou", view: "short" });
    expect((await read("read_paper_desk", { section: "notebooks" })).data).toEqual({ "Professor Lou": [{ day, text: "Testing RSI extremes." }] });
    expect((await read("read_paper_desk", { section: "activity" })).text).toContain("short signal");
    expect((await read("read_paper_desk", { section: "alerts" })).data[0]).toMatchObject({ bot: "Jack", level: 715 });
    expect((await read("read_paper_desk", { section: "rules" })).data.bankroll).toBe(100_000);
  });

  it("keeps the bots' alerts to the owner", async () => {
    process.env.ARCHIVE_ADMIN_USER_ID = "someone";
    expect((await read("read_paper_desk", { section: "alerts" })).text).not.toContain("715");
  });
});

describe("the leads read the rest of the app", () => {
  it("reads every market section, and searches the wire", async () => {
    for (const s of READ_TOOLS.find((t) => t.name === "read_market").input_schema.properties.section.enum) expect((await read("read_market", { section: s })).ok, s).toBe(true);
    const oil = (await read("read_market", { section: "news", search: "oil" })).data;
    expect(oil.headlines.map((h) => h.title)).toEqual(["Oil jumps on Iran"]);
    expect((await read("read_market", { section: "levels", symbol: "nvda" })).data.pivot).toBe(134);
    expect((await read("read_market", { section: "levels", symbol: "ZZZZ" })).text).toBe("No levels for ZZZZ.");
  });

  it("reads the Library, letters and settings of the signed-in trader only", async () => {
    store.set("user:user_1:archive", JSON.stringify({ archive: [
      { _id: "t1", _persona: "mike", _dateKey: "2026-12-30", bias: "bearish", headline: "Fade it", summary: "Long version", _outcome: { result: "hit", changePct: -1 }, _spotAtGen: 1 },
      { _id: "t2", bias: "bullish", headline: "Sample", _sample: true },
    ] }));
    store.set("user:user_2:archive", JSON.stringify({ archive: [{ _id: "secret", headline: "Not yours" }] }));
    store.set("newsletter:meta:letter-1", JSON.stringify({ title: "The wrap", sentAt: noon }));
    store.set("newsletter:letter-1", JSON.stringify({ title: "The wrap", sentAt: noon, html: "<style>p{}</style><p>Oil &amp; yields</p><p>led.</p>" }));
    store.set("user:user_1:settings", JSON.stringify({ risk: "balanced", revision: "r" }));
    store.set("overwatch:algo:cron:v1", JSON.stringify({ checkedAt: noon, entries: [{ symbol: "SPY", side: "long", signalTs: 1, status: "open" }] }));
    expect((await read("read_library", { section: "theses" })).data.map((t) => [t.id, t.lead, t.grade])).toEqual([["t1", "Cousin Mike", "hit"]]);
    expect((await read("read_library", { section: "thesis", id: "t1" })).data.summary).toBe("Long version");
    expect((await read("read_library", { section: "thesis", id: "secret" })).ok).toBe(false);
    expect((await read("read_library", { section: "scoreboard" })).data[0]).toMatchObject({ lead: "Cousin Mike", hitRatePct: 100, averageMoveInCallsFavourPct: 1 });
    expect((await read("read_library", { section: "letters" })).data[0].id).toBe("letter-1");
    expect((await read("read_library", { section: "letter", id: "letter-1" })).data.text).toBe("Oil & yields\nled.");
    expect((await read("read_library", { section: "settings" })).data).toEqual({ risk: "balanced" });
    expect((await read("read_library", { section: "algo" })).data.scheduledJournal).toHaveLength(1);
    expect(scoreboard([])).toEqual([]);
  });

  it("refuses an unknown section and reports a failure without details", async () => {
    expect((await read("read_library", { section: "constructor" })).ok).toBe(false);
    store.set("overwatch:paper:v1", "{broken");
    expect((await read("read_paper_desk", { section: "overview" })).text).toBe("That part of the app couldn't be read just now.");
  });
});

/* ------------------------------ in conversation ------------------------------ */

const sse = (blocks, stop) => new Response([
  ...blocks.flatMap((b, index) => [
    { type: "content_block_start", index, content_block: b.tool ? { type: "tool_use", id: b.tool.id, name: b.tool.name } : { type: "text", text: "" } },
    { type: "content_block_delta", index, delta: b.tool ? { type: "input_json_delta", partial_json: JSON.stringify(b.tool.input) } : { type: "text_delta", text: b.text } },
    { type: "content_block_stop", index },
  ]),
  { type: "message_delta", delta: { stop_reason: stop } },
].map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""), { status: 200 });

async function talk(body, ...replies) {
  process.env.ANTHROPIC_API_KEY = "sk-test";
  const upstream = vi.fn();
  replies.forEach((r) => upstream.mockResolvedValueOnce(r));
  vi.stubGlobal("fetch", upstream);
  const chunks = [];
  const res = { statusCode: 200, setHeader() {}, getHeader() {}, write: (c) => chunks.push(c), end(c) { if (c) chunks.push(c); this.writableEnded = true; }, on() {} };
  await voice.default({ method: "POST", url: "/api/voice?op=chat", query: {}, headers: req.headers, body, on() {} }, res);
  return { status: res.statusCode, events: chunks.join("").split("\n").filter(Boolean).map((l) => JSON.parse(l)), sent: upstream.mock.calls.map(([, o]) => JSON.parse(o.body)) };
}

describe("in conversation", () => {
  it("looks the answer up and hands it to the lead, with nothing to do in the app", async () => {
    const { events, sent } = await talk({ lead: "jack", text: "how are we doing on paper?" },
      sse([{ text: "Let me pull up the book." }, { tool: { id: "a", name: "read_paper_desk", input: { section: "overview" } } }], "tool_use"),
      sse([{ text: "I'm up a thousand." }], "end_turn"));
    expect(events.some((e) => e.type === "action")).toBe(false);
    const result = sent[1].messages.at(-1).content[0];
    expect(result).toMatchObject({ type: "tool_result", tool_use_id: "a" });
    expect(result.content).toContain('"openProfit":1000');
    expect(result.content).toMatch(/"accountValueNow":\d+/);
  });

  it("puts the next lead on with the whole conversation, as things they overheard", async () => {
    const history = [{ role: "user", text: "what's oil doing" }, { role: "assistant", by: "jack", text: "Up five percent." }, { role: "user", text: "get me Lou" }, { role: "assistant", by: "jack", text: "Here's Lou." }];
    const { sent } = await talk({ lead: "connors", handoff: "jack", text: "", history }, sse([{ text: "Hello." }], "end_turn"));
    const [heard, now] = sent[0].messages;
    expect(heard).toEqual({ role: "user", content: "what's oil doing\n[Jack told the trader] Up five percent.\nget me Lou\n[Jack told the trader] Here's Lou." });
    expect(now.content).toContain("Jack just put the trader through to you");
    // Back to Jack: his own words are his again, and Lou's are the ones overheard.
    const back = voice.sanitizeHistory([...history, { role: "assistant", by: "connors", text: "Mind the regime." }], "jack");
    expect(back.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(back.at(-1).text).toBe("[Professor Lou told the trader] Mind the regime.");
  });

  it("doesn't let the lead who was just handed the trader pass them on, or accept a made-up handoff", async () => {
    const { events } = await talk({ lead: "connors", handoff: "jack", text: "vol?" },
      sse([{ tool: { id: "h", name: "hand_off", input: { lead: "jack" } } }], "tool_use"), sse([{ text: "Vol is up." }], "end_turn"));
    expect(events.some((e) => e.type === "action")).toBe(false);
    expect((await talk({ lead: "connors", handoff: "nobody", text: "" })).status).toBe(400);
  });
});

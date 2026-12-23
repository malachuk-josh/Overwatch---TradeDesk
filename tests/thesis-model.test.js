import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { request, response } from "./helpers/http.js";

vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async () => "user_1"),
  redisCmd: vi.fn(async () => 1),
}));

const { default: handler, thesisRequestBody } = await import("../api/desk.js");

const live = { _meta: { quality: "live", sources: [] } };
const thesisRequest = () => request({
  body: { operation: "thesis", payload: { market: live, news: live, points: live, instrument: "SPY" } },
});
const reply = (extra = {}) => new Response(JSON.stringify({
  model: "claude-opus-5-6",
  stop_reason: "end_turn",
  content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify({ headline: "Written by the model" }) }],
  ...extra,
}));
const failure = (status) => new Response(JSON.stringify({ error: { message: "no" } }), { status });
const sentModels = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body).model);

// The shared helper's response, plus the streaming calls the keep-alive uses.
function streamingResponse() {
  const res = response();
  const end = res.end.bind(res);
  let written = "";
  res.headersSent = false;
  res.write = (chunk) => { res.headersSent = true; written += chunk; };
  res.end = (value) => end(written + value);
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (...args) => {
    if (res.headersSent) throw new Error("headers already sent");
    setHeader(...args);
  };
  return res;
}

async function build() {
  const res = streamingResponse();
  await handler(thesisRequest(), res);
  return { res, data: JSON.parse(res.body).data };
}

describe("thesis model call", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test";
    process.env.KV_REST_API_URL = "https://kv.test";
    process.env.KV_REST_API_TOKEN = "test";
    delete process.env.ANTHROPIC_MODEL;
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) delete process.env[key];
  });

  it("shapes the request for the model's generation", () => {
    const opus = thesisRequestBody("claude-opus-5-6", "p");
    expect(opus.thinking).toEqual({ type: "adaptive" });
    expect(opus.output_config).toEqual({ effort: "medium" });
    expect(opus.fallbacks).toBe("default");

    const haiku = thesisRequestBody("claude-haiku-4-5", "p");
    expect(haiku.thinking).toEqual({ type: "enabled", budget_tokens: 1600 });
    expect(haiku).not.toHaveProperty("output_config");
    expect(haiku).not.toHaveProperty("fallbacks");
  });

  it("uses Opus by default and names the model that answered", async () => {
    fetch.mockResolvedValueOnce(reply());
    const { data } = await build();
    expect(sentModels()).toEqual(["claude-opus-5-6"]);
    expect(fetch.mock.calls[0][1].headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
    expect(data.headline).toBe("Written by the model");
    expect(data._meta.sources[0].name).toContain("claude-opus-5-6");
  });

  it("goes straight to the backup when the request is rejected", async () => {
    fetch.mockResolvedValueOnce(failure(400)).mockResolvedValueOnce(reply({ model: "claude-haiku-4-5" }));
    const { data } = await build();
    expect(sentModels()).toEqual(["claude-opus-5-6", "claude-haiku-4-5"]);
    expect(data._meta.sources[0].name).toContain("claude-haiku-4-5");
  });

  it("goes straight to the backup after a timeout", async () => {
    fetch.mockRejectedValueOnce(new DOMException("late", "TimeoutError")).mockResolvedValueOnce(reply());
    await build();
    expect(sentModels()).toEqual(["claude-opus-5-6", "claude-haiku-4-5"]);
  });

  it("retries a quick failure on the same model first", async () => {
    fetch.mockResolvedValueOnce(failure(529)).mockResolvedValueOnce(reply());
    await build();
    expect(sentModels()).toEqual(["claude-opus-5-6", "claude-opus-5-6"]);
  });

  it("never uses a refused or cut-off reply, and ends on the template", async () => {
    fetch
      .mockResolvedValueOnce(reply({ stop_reason: "refusal" }))
      .mockResolvedValueOnce(reply({ stop_reason: "max_tokens" }))
      .mockResolvedValueOnce(failure(500));
    const { data } = await build();
    expect(data.headline).not.toBe("Written by the model");
    expect(data._meta.quality).toBe("partial");
  });

  it("keeps a slow response alive and still sends valid JSON", async () => {
    vi.useFakeTimers();
    fetch.mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(reply()), 35_000); }));
    const pending = build();
    await vi.advanceTimersByTimeAsync(35_000);
    const { res, data } = await pending;
    expect(res.body.startsWith("\n\n\n{")).toBe(true);
    expect(data.headline).toBe("Written by the model");
    expect(vi.getTimerCount()).toBe(0);
  });
});

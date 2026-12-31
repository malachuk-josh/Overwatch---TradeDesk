import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const answer = (event, res) => (url, options) => {
  const req = new EventEmitter();
  req.destroy = () => {};
  req.end = () => setTimeout(() => req.emit(event, res));
  answer.url = String(url);
  answer.options = options;
  return req;
};
const check = async (open, grant = { ok: true, status: 200, json: async () => ({ access_token: "tok" }) }) => {
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(async () => grant));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const { listeningWorks } = await import("../api/_deepgram.js");
  const ok = await listeningWorks("dg-secret", ["SPY"], { open });
  await listeningWorks("dg-secret", ["SPY"], { open });
  return { ok, log: log.mock.calls.flat().join("\n"), grants: fetch.mock.calls.length };
};

describe("Deepgram check", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("passes when the connection opens, and asks once in ten minutes", async () => {
    const r = await check(answer("upgrade", { statusCode: 101 }));
    expect(r).toMatchObject({ ok: true, grants: 1 });
    expect(answer.url).toContain("model=nova-3");
    expect(answer.options.headers["Sec-WebSocket-Protocol"]).toBe("bearer, tok");
  });

  it("reports why Deepgram refused, without the key or token", async () => {
    const r = await check(answer("response", { statusCode: 402, headers: { "dg-error": "Out of credits" } }));
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/402 Out of credits/);
    expect(r.log).not.toMatch(/dg-secret|tok\b/);
  });

  it("reports a key that can't make tokens", async () => {
    const r = await check(null, { ok: false, status: 403, json: async () => ({ err_msg: "Insufficient permissions." }) });
    expect(r.ok).toBe(false);
    expect(r.log).toMatch(/token status=403 Insufficient/);
  });

  it("doesn't turn listening off for a network hiccup", async () => {
    expect((await check(answer("error", new Error("x")))).ok).toBe(true);
  });
});

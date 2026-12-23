import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonBody, request, response } from "./helpers/http.js";

// A small in-memory Redis: enough for the library record and the finished-thesis hash.
const store = { library: null, runs: new Map(), failRuns: false };
vi.mock("../api/_userStore.js", async (importOriginal) => ({
  ...(await importOriginal()),
  authUserId: vi.fn(async () => "user_1"),
  redisCmd: vi.fn(async ([command, ...args]) => {
    if (command === "GET") return store.library;
    if (command === "EVAL" && String(args[0]).includes("HSET")) {
      if (store.failRuns) throw new Error("storage down");
      store.runs.set(args[3], args[4]);
      return 1;
    }
    if (command === "HVALS") return [...store.runs.values()];
    if (command === "HDEL") return args.slice(1).filter((id) => store.runs.delete(id)).length;
    return 1; // quota counters
  }),
  writeVersionedJson: vi.fn(async (_key, value) => {
    store.library = JSON.stringify({ ...value, revision: "r2" });
    return "r2";
  }),
}));
vi.mock("../api/archive/_shared.js", async (importOriginal) => ({
  ...(await importOriginal()),
  consumeRateLimit: vi.fn(async () => true),
}));

const { default: desk } = await import("../api/desk.js");
const { default: library } = await import("../api/user/archive.js");
const { mergeThesisRuns } = await import("../api/_thesisRuns.js");
const { waitForThesisRun, keepUnsaved } = await import("../src/thesisRun.js");

const live = { _meta: { quality: "live", sources: [] } };
const build = async (run = { id: "run-1", details: { _ts: 200, _instrument: "SPY", _notes: "mine" } }) => {
  const res = response();
  await desk(request({ body: { operation: "thesis", payload: { market: live, news: live, points: live, instrument: "SPY", run } } }), res);
  return res;
};
const readLibrary = async () => {
  const res = response();
  await library(request({ method: "GET" }), res);
  return jsonBody(res).data;
};
const saveLibrary = (archive) => library(request({ method: "PUT", body: { archive, baseRevision: "r1" } }), response());

describe("finished theses are kept on the account", () => {
  beforeEach(() => {
    process.env.KV_REST_API_URL = "https://kv.test";
    process.env.KV_REST_API_TOKEN = "test";
    delete process.env.ANTHROPIC_API_KEY;
    store.library = JSON.stringify({ archive: [{ _id: "old", _ts: 100 }], revision: "r1" });
    store.runs.clear();
    store.failRuns = false;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  });

  it("shows a thesis in the library even when no page saved it", async () => {
    await build();
    const entries = await readLibrary();
    expect(entries.map((e) => e._id)).toEqual(["run-1", "old"]);
    expect(entries[0]).toMatchObject({ _type: "thesis", _instrument: "SPY", _notes: "mine" });
    expect(entries[0].headline).toBeTruthy();
  });

  it("lets go of its copy once the library has it, so a delete sticks", async () => {
    await build();
    await saveLibrary(await readLibrary());
    await saveLibrary([{ _id: "old", _ts: 100 }]);
    expect((await readLibrary()).map((e) => e._id)).toEqual(["old"]);
  });

  it("keeps its copy when another device saves a library without it", async () => {
    await build();
    await saveLibrary([{ _id: "elsewhere", _ts: 150 }]);
    expect((await readLibrary()).map((e) => e._id)).toEqual(["run-1", "elsewhere"]);
  });

  it("still answers when the copy can't be stored", async () => {
    store.failRuns = true;
    const res = await build();
    expect(res.statusCode).toBe(200);
    expect(jsonBody(res).data.headline).toBeTruthy();
  });

  it("ignores a malformed run id", async () => {
    const res = await build({ id: "../x", details: {} });
    expect(res.statusCode).toBe(200);
    expect(store.runs.size).toBe(0);
  });

  it("places runs by time and never duplicates one", () => {
    const merged = mergeThesisRuns([{ _id: "c", _ts: 3 }, { _id: "a", _ts: 1 }], [{ _id: "b", _ts: 2 }, { _id: "c", _ts: 3 }]);
    expect(merged.map((e) => e._id)).toEqual(["c", "b", "a"]);
  });

  it("waits through a dropped connection until the thesis appears", async () => {
    vi.useFakeTimers();
    const load = vi.fn()
      .mockRejectedValueOnce(new TypeError("Load failed"))
      .mockResolvedValueOnce({ data: [] })
      .mockResolvedValue({ data: [{ _id: "run-1" }] });
    const found = waitForThesisRun(load, { id: "run-1", at: Date.now() });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await found).toEqual({ _id: "run-1" });

    const never = waitForThesisRun(async () => ({ data: [] }), { id: "x", at: Date.now() }, { limitMs: 10_000 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await never).toBeNull();
  });
});

describe("keepUnsaved", () => {
  it("carries a thesis the cloud copy doesn't have yet, and only that one", () => {
    const library = [{ _id: "a" }];
    expect(keepUnsaved(library, [{ _id: "new" }, { _id: "a" }]).map((e) => e._id)).toEqual(["new", "a"]);
    expect(keepUnsaved(library, [])).toBe(library);
  });
});

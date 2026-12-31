import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberDeleted, withoutDeleted } from "../src/deletedLetters.js";

describe("letters deleted on this device", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  let store;
  beforeEach(() => {
    store = {};
    vi.stubGlobal("localStorage", { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } });
  });
  it("stay gone when a cached list still has them", () => {
    rememberDeleted("a", 1000); rememberDeleted("c", 2000);
    expect(withoutDeleted(list, 90_000)).toEqual([{ id: "b" }]);
  });
  it("can come back later, if the same letter is published again", () => {
    rememberDeleted("a", 0);
    expect(withoutDeleted(list, 11 * 60_000)).toEqual(list);
  });
  it("shows everything when storage is empty, broken or blocked", () => {
    expect(withoutDeleted(list)).toEqual(list);
    store["overwatch:journal:deleted"] = "{oops";
    expect(withoutDeleted(list)).toEqual(list);
    vi.stubGlobal("localStorage", { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    rememberDeleted("a");
    expect(withoutDeleted(list)).toEqual(list);
  });
});

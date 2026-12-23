import { describe, expect, it } from "vitest";
import { unseenKeys, withSeen } from "../src/unseen.js";

describe("nav badges count only what is new", () => {
  it("flags nothing before the tab has a remembered list", () => {
    expect(unseenKeys(["a", "b"], null)).toEqual([]);
  });

  it("counts new items and clears them once shown", () => {
    const seen = withSeen(["a", "b"], null);
    expect(unseenKeys(["c", "a", "b"], seen)).toEqual(["c"]);
    expect(unseenKeys(["c", "a", "b"], withSeen(["c", "a", "b"], seen))).toEqual([]);
  });

  it("doesn't flag an item again when it drops off the feed and comes back", () => {
    const seen = withSeen(["b"], withSeen(["a", "b"], null));
    expect(unseenKeys(["a"], seen)).toEqual([]);
  });

  it("keeps the remembered list bounded, newest first", () => {
    const many = Array.from({ length: 500 }, (_, i) => `k${i}`);
    const seen = withSeen(["new"], many);
    expect(seen).toHaveLength(400);
    expect(seen[0]).toBe("new");
  });
});

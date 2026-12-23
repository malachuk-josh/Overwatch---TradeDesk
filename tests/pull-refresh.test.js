import { describe, expect, it } from "vitest";
import { PULL_TRIGGER, pullDistance } from "../src/pullRefresh.js";

describe("pull to refresh", () => {
  it("needs a clear downward pull to commit", () => {
    expect(pullDistance(0, 100)).toBeLessThan(PULL_TRIGGER);
    expect(pullDistance(0, 160)).toBeGreaterThanOrEqual(PULL_TRIGGER);
  });

  it("ignores upward and mostly-sideways moves", () => {
    expect(pullDistance(0, -80)).toBe(0);
    expect(pullDistance(200, 150)).toBe(0);
  });

  it("stops the indicator travelling off down the page", () => {
    expect(pullDistance(0, 5000)).toBe(pullDistance(0, 2000));
  });
});

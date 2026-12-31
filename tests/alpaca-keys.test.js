import { describe, expect, it } from "vitest";
import { account, keyNames } from "../api/_alpaca.js";

const found = { key: "k", secret: "s" };
describe("finding the Alpaca keys", () => {
  it.each([
    [{ ALPACA_PAPER_KEY: "k", ALPACA_PAPER_SECRET: " s\n" }],
    [{ APCA_API_KEY_ID: "k", APCA_API_SECRET_KEY: "s", APCA_API_BASE_URL: "https://x" }],
    [{ APCA_API_KEY: "k", APCA_API_SECRET: "s" }],
    [{ apca_api_key_id: "k", APCA_API_SECRET_KEY: "s" }],
    [{ APCA_API_KEY: "k", ALPACA_PAPER_KEY: "", APCA_API_SECRET_KEY: "s" }],
    [{ ALPACA_PAPER_KEY: "k", ALPACA_PAPER_SECRET: "s", APCA_API_KEY_ID: "other", APCA_API_SECRET_KEY: "other" }],
  ])("reads them under any of the usual names (%#)", (env) => {
    expect(account(env)).toEqual(found);
    expect(keyNames(env).missing).toEqual([]);
  });
  it("doesn't guess between two unfamiliar names, or invent a missing half", () => {
    expect(account({ APCA_KEY_ONE: "1", APCA_KEY_TWO: "2", APCA_SECRET_ONE: "3" })).toBeNull();
    expect(account({ APCA_API_SECRET_KEY: "s" })).toBeNull();
    expect(keyNames({ APCA_API_SECRET_KEY: "s", ANTHROPIC_API_KEY: "z" })).toEqual({ missing: ["ALPACA_PAPER_KEY"], similar: ["APCA_API_SECRET_KEY"] });
    expect(account({})).toBeNull();
  });
});

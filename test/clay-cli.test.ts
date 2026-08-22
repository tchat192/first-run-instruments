import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ClayError, ClayNotInstalled, ClayRateLimited, fixtureKey, getCredits, runClay } from "../src/clay-cli.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.resolve(here, "..", "fixtures");

describe("fixtureKey", () => {
  it("is deterministic and filesystem-safe", () => {
    expect(fixtureKey(["credits"])).toBe("credits");
    expect(fixtureKey(["tables", "list", "--limit", "50"])).toBe("tables_list_--limit_50");
    expect(fixtureKey(["tables", "rows", "list", "tbl_abc/xyz"])).toBe("tables_rows_list_tbl_abc-xyz");
  });
});

describe("runClay (replay)", () => {
  it("rejects nil/empty args", async () => {
    await expect(runClay([], { mode: "replay", fixturesDir: fixtures })).rejects.toBeInstanceOf(ClayError);
  });
  it("reads a fixture and returns typed JSON", async () => {
    const c = await getCredits({ mode: "replay", fixturesDir: fixtures });
    expect(typeof c.balance).toBe("number");
    expect(typeof c.actionExecutionBalance).toBe("number");
  });
  it("surfaces a missing fixture as a ClayError, not a crash", async () => {
    await expect(runClay(["nope"], { mode: "replay", fixturesDir: fixtures })).rejects.toMatchObject({ code: "fixture_missing" });
  });
  it("maps a rate-limited envelope fixture to ClayRateLimited with retryAfter", async () => {
    const p = runClay(["tables", "rows", "list", "tbl_ratelimited"], { mode: "replay", fixturesDir: fixtures });
    await expect(p).rejects.toBeInstanceOf(ClayRateLimited);
    await p.catch((e: ClayRateLimited) => expect(e.retryAfterSec).toBe(7));
  });
  it("maps a generic error envelope fixture to ClayError with its code", async () => {
    await expect(runClay(["tables", "query", "tbl_enterprise"], { mode: "replay", fixturesDir: fixtures })).rejects.toMatchObject({
      code: "auth_forbidden",
    });
  });
});

describe("runClay (live, binary absent)", () => {
  it("reports a missing binary as ClayNotInstalled", async () => {
    await expect(runClay(["whoami"], { mode: "live", bin: "clay-definitely-not-installed-xyz" })).rejects.toBeInstanceOf(ClayNotInstalled);
  });
});

/**
 * score-sync.test.ts — keeps SCORE.md (canonical) aligned with score.ts,
 * loop.ts, and lenses.ts, the same discipline as the verifier's sync test.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLAIM_FACTOR_IDS, PROVIDER_FACTOR_IDS, WEIGHTS } from "./score.js";
import { LOOP_STATES } from "./loop.js";
import { LANE_IDS, LANE_OWNERSHIP } from "./lenses.js";
import { CHANNELS, REQUEST_OUTCOMES } from "./requests.js";

const doctrine = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "SCORE.md"), "utf8");

describe("SCORE.md ↔ code sync", () => {
  it("every factor id in code appears in the doctrine", () => {
    for (const id of [...CLAIM_FACTOR_IDS, ...PROVIDER_FACTOR_IDS]) {
      expect(doctrine, `missing ${id} in SCORE.md`).toContain(`| ${id} `);
    }
  });

  it("doctrine table weights match WEIGHTS", () => {
    const rows = doctrine.match(/^\|\s*(CF\d|PF\d)\s*\|[^|]*\|\s*(\d+)\s*\|/gm) ?? [];
    expect(rows.length).toBe(CLAIM_FACTOR_IDS.length + PROVIDER_FACTOR_IDS.length);
    for (const row of rows) {
      const m = row.match(/^\|\s*(CF\d|PF\d)\s*\|[^|]*\|\s*(\d+)\s*\|/);
      expect(m).not.toBeNull();
      const [, id, w] = m!;
      expect(WEIGHTS[id as keyof typeof WEIGHTS], `weight drift for ${id}`).toBe(Number(w));
    }
  });

  it("band thresholds 70 and 40 appear in the doctrine", () => {
    expect(doctrine).toMatch(/verifiability_score ≥ 70/);
    expect(doctrine).toMatch(/40 ≤ verifiability_score < 70/);
    expect(doctrine).toMatch(/PASS additionally requires coverage ≥ 0\.75/);
  });

  it("every loop state and lane id appears in the doctrine", () => {
    for (const s of LOOP_STATES) expect(doctrine, `missing state ${s}`).toContain(s);
    for (const l of LANE_IDS) expect(doctrine, `missing lane ${l}`).toContain(l);
  });

  it("lane ownership matches the doctrine table", () => {
    for (const [lane, factors] of Object.entries(LANE_OWNERSHIP)) {
      const row = doctrine.split("\n").find((ln) => ln.startsWith(`| ${lane} `));
      expect(row, `missing ownership row for ${lane}`).toBeTruthy();
      for (const f of factors) expect(row!, `${lane} should own ${f} in doctrine`).toContain(f);
    }
  });

  it("the human-approve deviation is documented", () => {
    expect(doctrine).toMatch(/auto-drafts and never auto-sends/);
  });
});

describe("request-clock doctrine sync", () => {
  it("contains every RQ rule id", () => {
    for (let n = 1; n <= 7; n += 1) {
      expect(doctrine, `missing RQ${n} in SCORE.md`).toContain(`| RQ${n} |`);
    }
  });

  it("exports both channels and all five outcomes named by the doctrine", () => {
    expect(CHANNELS).toEqual(["cpra", "press"]);
    expect(REQUEST_OUTCOMES).toEqual(["pending", "produced", "referred", "denied", "silence"]);
    for (const value of [...CHANNELS, ...REQUEST_OUTCOMES]) {
      expect(doctrine).toContain(`\`${value}\``);
    }
  });
});

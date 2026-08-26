import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CROSSWALK } from "./crosswalk.js";

const doctrine = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "CROSSWALK.md"), "utf8");

describe("CROSSWALK.md ↔ crosswalk.json sync", () => {
  it("keeps every registered family and one-way subset in the doctrine", () => {
    const prose = doctrine.replaceAll("`", "");
    for (const family of CROSSWALK.metric_families) expect(doctrine).toContain(`\`${family}\``);
    for (const rule of CROSSWALK.subsets) {
      expect(doctrine).toContain(`\`${rule.narrower}\` → \`${rule.broader}\``);
      expect(prose).toContain(rule.rationale);
    }
  });

  it("keeps every forbidden rationale represented in the doctrine", () => {
    const rationales = [...new Set(CROSSWALK.forbidden.map((rule) => rule.rationale))];
    for (const rationale of rationales) expect(doctrine).toContain(rationale);
  });
});

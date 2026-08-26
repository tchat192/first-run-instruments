import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compatible, type Compatibility } from "./crosswalk.js";
import { parseCsvRecords } from "./corpus-manifest.js";

const here = dirname(fileURLToPath(import.meta.url));
const referenceRoot = resolve(here, "../../../show-your-work");

function ledgerReading(gate: string): Compatibility {
  if (gate.includes("no pre-registered public dataset")) return "needs_review";
  if (gate.includes("authorized positions ≠ employees hired")) return "incompatible";
  return "compatible";
}

// The reference ledger lives in a sibling working directory that is not part of
// this repository; on a standalone clone this reality check skips rather than
// fails. The pinned disagreements it asserts are documented in CROSSWALK.md.
describe.skipIf(!existsSync(resolve(referenceRoot, "CLAIMS_LEDGER.csv")))("crosswalk reality check against Show Your Work", () => {
  it("evaluates every populated compatibility_gate and pins disagreements as ledger findings", () => {
    const ledger = parseCsvRecords(readFileSync(resolve(referenceRoot, "CLAIMS_LEDGER.csv"), "utf8"));
    const datasets = parseCsvRecords(readFileSync(resolve(referenceRoot, "dataset-map.csv"), "utf8"));
    const byId = new Map(datasets.map((row) => [row.dataset_id, row]));
    const gated = ledger.filter((row) => (row.compatibility_gate ?? "").trim().length > 0);

    const comparisons = gated.map((row) => {
      const dataset = byId.get(row.dataset_id ?? "");
      const allowed = (dataset?.allowed_verbs ?? "").split("|").filter(Boolean);
      const actual = compatible(row.claim_verb, allowed);
      const expected = ledgerReading(row.compatibility_gate!);
      return { claim_id: row.claim_id, claim_verb: row.claim_verb, expected, actual };
    });

    expect(comparisons).toHaveLength(gated.length);
    expect(comparisons.every((row) => row.actual === "compatible"
      || row.actual === "incompatible" || row.actual === "needs_review")).toBe(true);

    const disagreements = comparisons.filter((row) => row.actual !== row.expected);
    expect(disagreements).toEqual([
      { claim_id: "C003", claim_verb: "reduced", expected: "compatible", actual: "needs_review" },
      { claim_id: "C004", claim_verb: "cut", expected: "compatible", actual: "needs_review" },
      { claim_id: "C006", claim_verb: "opened", expected: "compatible", actual: "needs_review" },
      { claim_id: "C008", claim_verb: "reduced", expected: "compatible", actual: "needs_review" },
      { claim_id: "C009", claim_verb: "increased", expected: "compatible", actual: "needs_review" },
      { claim_id: "C010", claim_verb: "increased", expected: "compatible", actual: "needs_review" },
      { claim_id: "C011", claim_verb: "placed", expected: "compatible", actual: "needs_review" },
      { claim_id: "C013", claim_verb: "ratio", expected: "compatible", actual: "needs_review" },
      { claim_id: "C016", claim_verb: "budgeted", expected: "compatible", actual: "needs_review" },
      { claim_id: "C017", claim_verb: "beds", expected: "compatible", actual: "needs_review" },
      { claim_id: "C021", claim_verb: "funded", expected: "compatible", actual: "needs_review" },
      { claim_id: "C022", claim_verb: "deaths", expected: "compatible", actual: "needs_review" },
      { claim_id: "C023", claim_verb: "underspent", expected: "compatible", actual: "needs_review" },
      { claim_id: "C026", claim_verb: "authorized", expected: "incompatible", actual: "needs_review" },
      { claim_id: "C028", claim_verb: "awarded", expected: "compatible", actual: "needs_review" },
    ]);
  });
});

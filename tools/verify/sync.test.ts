/**
 * sync.test.ts — the three layers must agree (see rubric/SYNC.md).
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JUDGE_RULE_REFERENCES, JUDGE_SYSTEM } from "./rubric/prompt.js";
import { RULE_IDS, runOfflineRules, runPageRules, type ClaimRow, type PageInfo } from "./rubric/rules.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const doctrine = readFileSync(path.join(here, "rubric", "doctrine.md"), "utf8");
const rulesSrc = readFileSync(path.join(here, "rubric", "rules.ts"), "utf8");

/** Parse the doctrine's rule table: | Id | Name | Check | Severity | */
function doctrineRules(): Array<{ id: string; name: string; severity: "fail" | "warn" }> {
  const out: Array<{ id: string; name: string; severity: "fail" | "warn" }> = [];
  for (const line of doctrine.split("\n")) {
    const m = /^\|\s*(V\d{2})\s*\|\s*([a-z_]+)\s*\|.*\|\s*(fail|warn)\s*\|\s*$/.exec(line);
    if (m) out.push({ id: m[1]!, name: m[2]!, severity: m[3] as "fail" | "warn" });
  }
  return out;
}

describe("doctrine ↔ rules.ts", () => {
  const d = doctrineRules();
  it("doctrine table parses and covers every RULE_ID", () => {
    expect(d.length).toBeGreaterThanOrEqual(12);
    expect(d.map((x) => x.id).sort()).toEqual([...RULE_IDS].sort());
  });
  it("every doctrine rule has a check function in rules.ts with the same severity", () => {
    for (const r of d) {
      expect(rulesSrc, `missing check for ${r.id}`).toMatch(new RegExp(`export function check${r.id}\\(`));
      // severity literal must appear in that function body
      const fnStart = rulesSrc.indexOf(`export function check${r.id}(`);
      const fnEnd = rulesSrc.indexOf("\nexport function", fnStart + 1);
      const body = rulesSrc.slice(fnStart, fnEnd === -1 ? undefined : fnEnd);
      expect(body, `${r.id} severity should be ${r.severity}`).toContain(`severity: "${r.severity}"`);
    }
  });
  it("model-grading boundaries stay in doctrine and the runtime prompt", () => {
    for (const id of ["V02", "V04", "V05", "V07", "V08"]) expect(RULE_IDS).toContain(id);
    for (const id of JUDGE_RULE_REFERENCES) {
      expect(RULE_IDS).toContain(id);
      expect(JUDGE_SYSTEM).toContain(id);
    }
    expect(doctrine).toContain("What the judge must never decide alone");
    expect(doctrine).toContain("What model grading never decides alone");
    for (const text of [
      "decided deterministically, never by a model",
      "No model output alone triggers an action toward a real person",
      "A model never grades output it produced itself",
      "Band thresholds and rubric weights are human policy, versioned in doctrine",
      "Irreversible state transitions require a human",
    ]) expect(doctrine).toContain(text);
    for (const text of [
      "decided deterministically, never by you",
      "Your output alone must never trigger an action toward a real person",
      "Never grade output that you produced yourself",
      "Band thresholds and rubric weights are human policy, versioned in doctrine",
      "Irreversible state transitions require a human",
      "does this page support this claim",
      "quoted span is checked deterministically",
    ]) expect(JUDGE_SYSTEM).toContain(text);
  });
});

describe("rules.ts ↔ codenode.py on shared golden cases", () => {
  const golden = JSON.parse(readFileSync(path.join(here, "golden", "cases.json"), "utf8")) as { cases: Array<{ name: string; row: ClaimRow; pageKey?: string }> };
  const pages = JSON.parse(readFileSync(path.join(here, "golden", "pages.json"), "utf8")) as Record<string, PageInfo>;
  const OFFLINE_IN_PY = new Set(["V01", "V02", "V03", "V04", "V10"]);
  const PAGE_IN_PY = new Set(["V05", "V07", "V08"]);

  it("python port agrees with TypeScript on every golden case it covers (page supplied when the case has one)", () => {
    const inputs = golden.cases.map((c) => {
      const p = c.pageKey ? (pages[c.pageKey] ?? { status: 404, text: "" }) : null;
      return p ? { ...c.row, page_text: p.text, page_status: p.status } : { ...c.row };
    });
    const out = execFileSync("python3", [path.join(here, "codenode.py")], { input: JSON.stringify(inputs), encoding: "utf8" });
    const py = JSON.parse(out) as Array<{ passed: boolean; findings: Array<{ ruleId: string; severity: string }>; not_found_ok: boolean; page_checked: boolean; needs_page_check: boolean }>;
    expect(py.length).toBe(golden.cases.length);
    golden.cases.forEach((c, i) => {
      const tsOffline = runOfflineRules(c.row).map((f) => f.ruleId).filter((id) => OFFLINE_IN_PY.has(id)).sort();
      const page = c.pageKey ? (pages[c.pageKey] ?? { status: 404, text: "" }) : null;
      const offlinePassed = !runOfflineRules(c.row).some((f) => f.severity === "fail");
      const tsPage = page && offlinePassed && c.row.found === true ? runPageRules(c.row, page).map((f) => f.ruleId).filter((id) => PAGE_IN_PY.has(id)).sort() : [];
      const pyIds = py[i]!.findings.map((f) => f.ruleId).sort();
      expect(pyIds, c.name).toEqual([...tsOffline, ...tsPage].sort());
    });
  });

  it("python gate fails closed: found=true with an empty supplied page fails V05; no page supplied → needs_page_check", () => {
    const base = { id: "x", entity: "Harbor Light Library Friends", claim: "raised $12,400", found: true, sourceUrl: "https://harborlightfriends.example/news/2025-book-sale" };
    const out = execFileSync("python3", [path.join(here, "codenode.py")], {
      input: JSON.stringify([{ ...base, page_text: "" }, { ...base, page_text: "x", page_status: 404 }, { ...base, page_text: null, page_status: null }, { ...base }]),
      encoding: "utf8",
    });
    const py = JSON.parse(out) as Array<{ passed: boolean; findings: Array<{ ruleId: string }>; page_checked: boolean; needs_page_check: boolean }>;
    expect(py[0]!.passed).toBe(false);
    expect(py[0]!.findings.map((f) => f.ruleId)).toEqual(["V05"]);
    expect(py[1]!.findings.map((f) => f.ruleId)).toEqual(["V05"]);
    expect(py[2]!.findings.map((f) => f.ruleId)).toEqual(["V05"]);
    expect(py[3]!.passed).toBe(true);
    expect(py[3]!.page_checked).toBe(false);
    expect(py[3]!.needs_page_check).toBe(true);
  });

  it("every rule id has at least one failing golden case (V11/V12 are covered by dedicated tests)", () => {
    const covered = new Set<string>();
    for (const c of golden.cases) for (const id of [...(c as { expectOffline?: string[] }).expectOffline ?? [], ...(c as { expectPage?: string[] }).expectPage ?? []]) covered.add(id);
    const rulesTest = readFileSync(path.join(here, "rules.test.ts"), "utf8");
    for (const id of RULE_IDS) {
      if (id === "V11" || id === "V12") expect(rulesTest, `${id} needs a dedicated test`).toContain(id);
      else expect(covered.has(id), `${id} has no failing golden case`).toBe(true);
    }
  });
});

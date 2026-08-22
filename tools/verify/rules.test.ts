import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkV11, numberOnPage, numericTokens, quoteCoverage, registrableDomain, runOfflineRules, runPageRules, summarize, type ClaimRow, type PageInfo } from "./rubric/rules.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(readFileSync(path.join(here, "golden", "cases.json"), "utf8")) as {
  cases: Array<{ name: string; row: ClaimRow; expectOffline: string[]; expectPage?: string[]; pageKey?: string; notFoundOk?: boolean }>;
  batchV11: { url: string; claims: string[] };
};
const pages = JSON.parse(readFileSync(path.join(here, "golden", "pages.json"), "utf8")) as Record<string, PageInfo>;

describe("golden cases — offline rules", () => {
  for (const c of golden.cases) {
    it(c.name, () => {
      const ids = runOfflineRules(c.row).map((f) => f.ruleId).sort();
      expect(ids).toEqual([...c.expectOffline].sort());
      if (c.notFoundOk) expect(summarize(runOfflineRules(c.row), c.row).notFoundOk).toBe(true);
    });
  }
});

describe("golden cases — page rules", () => {
  for (const c of golden.cases.filter((x) => x.expectPage)) {
    it(c.name, () => {
      const page = c.pageKey ? (pages[c.pageKey] ?? { status: 404, text: "" }) : null;
      const ids = runPageRules(c.row, page).map((f) => f.ruleId).sort();
      expect(ids).toEqual([...(c.expectPage ?? [])].sort());
    });
  }
});

describe("helpers", () => {
  it("numericTokens normalizes separators, percent, currency; keeps years", () => {
    expect(numericTokens("raised $12,400 in 2025, up 6% to 4,150 students; 3.5 FTE")).toEqual(["12400", "2025", "6", "4150", "3.5"]);
  });
  it("numberOnPage matches with or without thousands separators, not substrings", () => {
    expect(numberOnPage("12400", "raised $12,400 for")).toBe(true);
    expect(numberOnPage("4150", "4150 students")).toBe(true);
    expect(numberOnPage("150", "4,150 students")).toBe(false); // 150 is inside 4,150
    expect(numberOnPage("6", "up 6% from")).toBe(true);
    expect(numberOnPage("2025", "fall 2025")).toBe(true);
  });
  it("quoteCoverage tolerates punctuation/case/curly quotes and measures contiguous coverage", () => {
    expect(quoteCoverage("The 2025 book sale raised $12,400", "the 2025 book sale raised $12,400 for the branch")).toBe(1);
    expect(quoteCoverage("“raised $12,400 for the branch”", "The 2025 book sale raised $12,400 for the branch.")).toBe(1);
    expect(quoteCoverage("our record-breaking gala raised $12,400 for new computers", "The 2025 book sale raised $12,400 for the branch")).toBeLessThan(0.9);
    expect(quoteCoverage("", "anything")).toBe(0);
  });
  it("registrableDomain collapses subdomains and handles co.uk style", () => {
    expect(registrableDomain("news.example.org")).toBe("example.org");
    expect(registrableDomain("www.shop.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("example.com")).toBe("example.com");
  });
});

describe("V12 confidence vocabulary", () => {
  it("warns when a vocabulary is configured and the value is outside it; silent otherwise", () => {
    const row: ClaimRow = { id: "c", claim: "x", found: true, sourceUrl: "https://a.example/p", confidence: "very high" };
    expect(runOfflineRules(row, { confidenceVocabulary: ["high", "medium", "low"] }).map((f) => f.ruleId)).toEqual(["V12"]);
    expect(runOfflineRules({ ...row, confidence: "High" }, { confidenceVocabulary: ["high", "medium", "low"] })).toEqual([]);
    expect(runOfflineRules(row)).toEqual([]);
  });
});

describe("V11 batch duplicate citation", () => {
  it("warns every row when > threshold distinct claims cite one URL", () => {
    const rows: ClaimRow[] = golden.batchV11.claims.map((claim, i) => ({ id: `d${i}`, claim, found: true, sourceUrl: golden.batchV11.url }));
    const m = checkV11(rows, {});
    expect(m.size).toBe(6);
    expect([...m.values()][0]!.ruleId).toBe("V11");
  });
  it("does not warn at or below threshold, or for identical claims", () => {
    const same: ClaimRow[] = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, claim: "same claim", found: true, sourceUrl: "https://x.example/p" }));
    expect(checkV11(same, {}).size).toBe(0);
    const five: ClaimRow[] = Array.from({ length: 5 }, (_, i) => ({ id: `f${i}`, claim: `claim ${i}`, found: true, sourceUrl: "https://x.example/p" }));
    expect(checkV11(five, {}).size).toBe(0);
  });
});

describe("shadow paths", () => {
  it("page rules are skipped (not crashed) when no page", () => {
    const row: ClaimRow = { id: "n", claim: "x 5", found: true, sourceUrl: "https://a.example/p", quote: "q", entity: "Some Org" };
    const ids = runPageRules(row, null).map((f) => f.ruleId);
    expect(ids).toEqual(["V05"]);
  });
  it("empty body counts as unreachable", () => {
    const row: ClaimRow = { id: "n", claim: "x", found: true, sourceUrl: "https://a.example/p" };
    expect(runPageRules(row, { status: 200, text: "   " }).map((f) => f.ruleId)).toEqual(["V05"]);
  });
});

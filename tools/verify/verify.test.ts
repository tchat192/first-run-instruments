import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeFetcher } from "./fetch.js";
import { FakeJudge } from "./judge.js";
import type { ClaimRow, PageInfo } from "./rubric/rules.js";
import { renderMarkdown, verifyBatch } from "./verify.js";
import { mapRows, parseMap } from "./cli.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pages = JSON.parse(readFileSync(path.join(here, "golden", "pages.json"), "utf8")) as Record<string, PageInfo>;
const golden = JSON.parse(readFileSync(path.join(here, "golden", "cases.json"), "utf8")) as { cases: Array<{ row: ClaimRow }> };
const rows = golden.cases.map((c) => c.row);
const fixtureRoot = path.join(here, "..", "..", "fixtures");

describe("verifyBatch end-to-end (fake fetcher + fake judge)", () => {
  it("routes rows to the right final status and only judges what passed", async () => {
    const fetcher = new FakeFetcher(pages);
    const judge = new FakeJudge([
      { claimIncludes: "$12,400", answer: { verdict: "supported", supporting_span: "The 2025 book sale raised $12,400 for the branch", reasoning: "page states it", confidence: 0.95 } },
      { claimIncludes: "4,150 students, up 6%", answer: { verdict: "supported", supporting_span: "4,150 students, up 6% from fall 2024", reasoning: "stated", confidence: 0.9 } },
    ]);
    const { results, summary } = await verifyBatch(rows, { fetcher, judge });
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    expect(byId["g01"]!.status).toBe("supported");
    expect(byId["g02"]!.status).toBe("not_found_ok");
    expect(byId["g03"]!.status).toBe("rejected");
    expect(byId["g04"]!.status).toBe("rejected");
    expect(byId["g05"]!.status).toBe("rejected");
    expect(byId["g06"]!.status).toBe("rejected");
    expect(byId["g07"]!.status).toBe("rejected");
    expect(byId["g08"]!.status).toBe("rejected"); // homepage boilerplate: V08 fails (4,150 not on page) → rejected before judge
    expect(byId["g09"]!.status).toBe("rejected"); // 404
    expect(byId["g10"]!.status).toBe("rejected"); // number mismatch
    expect(byId["g11"]!.status).toBe("rejected"); // quote mismatch
    expect(byId["g12"]!.status).toBe("rejected"); // entity not on page
    expect(byId["g13"]!.status).toBe("supported");
    // judge only saw rows that passed deterministic checks
    expect(judge.calls.map((c) => c.claim).sort()).toEqual([rows.find((r) => r.id === "g01")!.claim, rows.find((r) => r.id === "g13")!.claim].sort());
    // not-found rows were never fetched
    expect(fetcher.calls).not.toContain("https://riversidemutualaid.example/");
    expect(summary.byStatus.rejected).toBe(10);
    expect(summary.rates.fabricationUnderNotFound).toBeCloseTo(2 / 3, 5); // g03,g04 of g02,g03,g04
    expect(summary.judgeCalls).toBe(2);
    const md = renderMarkdown(results, summary);
    expect(md).toContain("# claygent-verify report");
    expect(md).toContain("| g01 | supported |");
  });

  it("evaluator disagreement: deterministic pass but judge says unsupported is reported, not hidden", async () => {
    const fetcher = new FakeFetcher(pages);
    const judge = new FakeJudge([], { verdict: "unsupported", supporting_span: null, reasoning: "page mentions the number in another context", confidence: 0.7 });
    const { results } = await verifyBatch([rows.find((r) => r.id === "g01")!], { fetcher, judge });
    expect(results[0]!.status).toBe("unsupported");
    expect(results[0]!.findings.some((f) => f.severity === "fail")).toBe(false);
  });

  it("judge's fabricated supporting_span rejects the judge output (V07 fail) and flags spanMismatch", async () => {
    const fetcher = new FakeFetcher(pages);
    const judge = new FakeJudge([{ claimIncludes: "$12,400", answer: { verdict: "supported", supporting_span: "a sentence that is not on the page at all", reasoning: "x", confidence: 0.9 } }]);
    const { results } = await verifyBatch([rows.find((r) => r.id === "g01")!], { fetcher, judge });
    expect(results[0]!.status).toBe("rejected");
    expect(results[0]!.spanMismatch).toBe(true);
    expect(results[0]!.judged?.verdict).toBe("supported"); // kept for the human reviewer
    expect(results[0]!.findings.some((f) => f.ruleId === "V07" && f.severity === "fail")).toBe(true);
  });

  it("keeps layer precedence visible across the three disagreement fixtures", async () => {
    const disagreementRows = JSON.parse(readFileSync(path.join(fixtureRoot, "verify-disagreement-rows.json"), "utf8")) as ClaimRow[];
    const disagreementPages = JSON.parse(readFileSync(path.join(fixtureRoot, "verify-disagreement-pages.json"), "utf8")) as Record<string, PageInfo>;
    const judgeFixture = JSON.parse(readFileSync(path.join(fixtureRoot, "verify-disagreement-judge.json"), "utf8")) as {
      script: ConstructorParameters<typeof FakeJudge>[0];
      fallback: ConstructorParameters<typeof FakeJudge>[1];
    };
    const judge = new FakeJudge(judgeFixture.script, judgeFixture.fallback);
    const { results, summary } = await verifyBatch(disagreementRows, { fetcher: new FakeFetcher(disagreementPages), judge, concurrency: 1 });
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));

    expect(byId["d01"]!.status).toBe("unsupported");
    expect(byId["d01"]!.findings).toEqual([]);
    expect(byId["d01"]!.judged?.verdict).toBe("unsupported");

    expect(byId["d02"]!.status).toBe("rejected");
    expect(byId["d02"]!.findings.some((f) => f.ruleId === "V07" && f.severity === "fail")).toBe(true);
    expect(byId["d02"]!.judged).toBeUndefined();

    expect(byId["d03"]!.status).toBe("rejected");
    expect(byId["d03"]!.judged?.verdict).toBe("supported");
    expect(byId["d03"]!.spanMismatch).toBe(true);
    expect(summary.judgeCalls).toBe(2);
    expect(judge.calls.map((c) => c.claim)).not.toContain(disagreementRows[1]!.claim);

    const counterfactual = new FakeJudge(judgeFixture.script, judgeFixture.fallback);
    const d02 = disagreementRows[1]!;
    const d02Answer = await counterfactual.judge({ entity: d02.entity ?? null, claim: d02.claim!, url: d02.sourceUrl!, pageText: disagreementPages[d02.sourceUrl!]!.text });
    expect(d02Answer.verdict).toBe("supported");
  });

  it("maxJudge caps model calls; overflow rows are unjudged, not rejected", async () => {
    const fetcher = new FakeFetcher(pages);
    const judge = new FakeJudge([]);
    const two = [rows.find((r) => r.id === "g01")!, rows.find((r) => r.id === "g13")!];
    const { results, summary } = await verifyBatch(two, { fetcher, judge, maxJudge: 1, concurrency: 1 });
    expect(summary.judgeCalls).toBe(1);
    expect(results.map((r) => r.status).sort()).toEqual(["unjudged", "unsupported"]);
  });

  it("no judge → deterministic only; passing rows are unjudged", async () => {
    const { results } = await verifyBatch([rows.find((r) => r.id === "g01")!], { fetcher: new FakeFetcher(pages), judge: null });
    expect(results[0]!.status).toBe("unjudged");
  });

  it("judge failure is a warn, not a crash", async () => {
    const judge = { judge: async () => { throw new Error("boom"); } };
    const { results } = await verifyBatch([rows.find((r) => r.id === "g01")!], { fetcher: new FakeFetcher(pages), judge });
    expect(results[0]!.status).toBe("unjudged");
    expect(results[0]!.findings.some((f) => f.message.includes("judge unavailable"))).toBe(true);
  });

  it("empty batch → empty results and zeroed summary", async () => {
    const { results, summary } = await verifyBatch([], { fetcher: new FakeFetcher({}), judge: null });
    expect(results).toEqual([]);
    expect(summary.rows).toBe(0);
  });
});

describe("cli mapping from Clay rows", () => {
  it("maps Clay cells {status,value} through --map and infers found when no found column", () => {
    const map = parseMap("claim=Research,url=Source,entity=Name,confidence=Conf");
    const raw = [
      { id: "rec_1", Name: { status: "success", value: "Harbor Light Library Friends" }, Research: { status: "success", value: "raised $12,400" }, Source: { status: "success", value: "https://h.example/p" }, Conf: { status: "success", value: "high" } },
      { id: "rec_2", Name: { status: "success", value: "X" }, Research: { status: "error", value: null }, Source: { status: "empty" } },
    ];
    const rows = mapRows(raw, map);
    expect(rows[0]).toMatchObject({ id: "rec_1", entity: "Harbor Light Library Friends", claim: "raised $12,400", sourceUrl: "https://h.example/p", found: true, confidence: "high" });
    expect(rows[1]).toMatchObject({ id: "rec_2", claim: null, sourceUrl: null, found: false });
  });
  it("rejects a map without claim/url", () => {
    expect(() => parseMap("entity=Name")).toThrow();
  });
});

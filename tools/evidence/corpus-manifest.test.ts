import { describe, expect, it } from "vitest";
import {
  CorpusInputError,
  CorpusUpstreamError,
  buildCorpusManifest,
  parseChunkLogCsv,
  parseCsvRecords,
  parseRunLogJsonl,
} from "./corpus-manifest.js";

const hashA = "a".repeat(64);
const hashB = "b".repeat(64);
const hashC = "c".repeat(64);

describe("corpus manifest", () => {
  it("emits PDF coverage and both required gap kinds from synthetic fixtures", () => {
    const result = buildCorpusManifest(
      [
        { source_pdf: "100-agenda.pdf", sha256: hashA },
        { source_pdf: "200-agenda.pdf", sha256: hashB },
        { source_pdf: "300-agenda.pdf", sha256: hashC },
      ],
      [
        { chunk_id: "CH_100_p1", source_pdf: "https://example.test/documents?id=100-agenda.pdf" },
        { chunk_id: "CH_100_p2", source_pdf: "https://example.test/documents?id=100-agenda.pdf" },
        { chunk_id: "CH_200_p1", source_pdf: "200-agenda.pdf" },
      ],
      [
        { chunk_id: "CH_100_p1", run_id: "run-1", status: "completed" },
        { chunk_id: "CH_100_p2", run_id: "run-2", status: "error" },
        { chunk_id: "CH_200_p1", run_id: "run-3", status: "completed" },
      ],
    );

    expect(result.manifest).toEqual([
      { source_pdf: "100-agenda.pdf", sha256: hashA, chunked: true, chunks: ["CH_100_p1", "CH_100_p2"], runs_completed: 1 },
      { source_pdf: "200-agenda.pdf", sha256: hashB, chunked: true, chunks: ["CH_200_p1"], runs_completed: 1 },
      { source_pdf: "300-agenda.pdf", sha256: hashC, chunked: false, chunks: [], runs_completed: 0 },
    ]);
    expect(result.gaps).toEqual([
      { kind: "chunk_never_run", source_pdf: "100-agenda.pdf", chunk_id: "CH_100_p2" },
      { kind: "pdf_never_chunked", source_pdf: "300-agenda.pdf" },
    ]);
  });

  it("parses the real chunker CSV shape including multiline quoted text", () => {
    const csv = "chunk_id,agenda_date,source_url,page,chunk_text\n"
      + 'CH_1,2026-01-01,"https://example.test/documents?id=100-agenda.pdf",1,"line one\nline ""two"""\n';
    expect(parseCsvRecords(csv)[0]?.chunk_text).toBe('line one\nline "two"');
    expect(parseChunkLogCsv(csv)).toEqual([{
      chunk_id: "CH_1",
      source_pdf: "https://example.test/documents?id=100-agenda.pdf",
    }]);
  });

  it("parses the Stage 1 JSONL run shape and counts only completed runs", () => {
    expect(parseRunLogJsonl([
      '{"chunk":"CH_1","runId":"run-1","status":"completed"}',
      '{"chunk":"CH_2","runId":"run-2","status":"error"}',
    ].join("\n"))).toEqual([
      { chunk_id: "CH_1", run_id: "run-1", status: "completed" },
      { chunk_id: "CH_2", run_id: "run-2", status: "error" },
    ]);
  });

  it("covers empty, nil, malformed-upstream, and unknown-reference paths", () => {
    expect(buildCorpusManifest([], [], [])).toEqual({ manifest: [], gaps: [] });
    expect(() => buildCorpusManifest(null, [], [])).toThrow(CorpusInputError);
    expect(() => parseRunLogJsonl("not-json")).toThrow(CorpusUpstreamError);
    expect(() => buildCorpusManifest(
      [{ source_pdf: "100.pdf", sha256: hashA }],
      [{ chunk_id: "CH_X", source_pdf: "missing.pdf" }],
      [],
    )).toThrow(/unknown source PDF/);
  });
});

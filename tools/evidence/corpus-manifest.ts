/**
 * Corpus completeness: one manifest row per source PDF, plus closed-world gaps.
 * buildCorpusManifest is pure; the bottom-of-file CLI is the thin I/O adapter.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface AgendaSource {
  source_pdf: string;
  sha256: string;
}

export interface ChunkLogRow {
  chunk_id: string;
  source_pdf: string;
}

export interface RunLogRow {
  chunk_id: string;
  run_id: string;
  status: string;
}

export interface CorpusManifestRow {
  source_pdf: string;
  sha256: string;
  chunked: boolean;
  chunks: string[];
  runs_completed: number;
}

export type CorpusGap =
  | { kind: "pdf_never_chunked"; source_pdf: string }
  | { kind: "chunk_never_run"; source_pdf: string; chunk_id: string };

export interface CorpusManifestResult {
  manifest: CorpusManifestRow[];
  gaps: CorpusGap[];
}

export class CorpusInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorpusInputError";
  }
}

export class CorpusUpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorpusUpstreamError";
  }
}

function requireText(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CorpusInputError(`${field} must be a non-empty string`);
  }
}

function sourceKey(value: string): string {
  try {
    const url = new URL(value);
    const id = url.searchParams.get("id");
    return basename(id ?? url.pathname).toLowerCase();
  } catch {
    return basename(value).toLowerCase();
  }
}

/** Closed-world, deterministic correlation of PDFs, chunks, and completed runs. */
export function buildCorpusManifest(
  sources: ReadonlyArray<AgendaSource> | null | undefined,
  chunks: ReadonlyArray<ChunkLogRow> | null | undefined,
  runs: ReadonlyArray<RunLogRow> | null | undefined,
): CorpusManifestResult {
  if (!sources || !chunks || !runs) throw new CorpusInputError("sources, chunks, and runs are required");

  const sourceByKey = new Map<string, AgendaSource>();
  for (const source of sources) {
    requireText(source.source_pdf, "source_pdf");
    if (!/^[a-f0-9]{64}$/i.test(source.sha256)) {
      throw new CorpusInputError(`invalid sha256 for ${source.source_pdf}`);
    }
    const key = sourceKey(source.source_pdf);
    if (sourceByKey.has(key)) throw new CorpusInputError(`duplicate source PDF ${source.source_pdf}`);
    sourceByKey.set(key, source);
  }

  const chunkById = new Map<string, ChunkLogRow>();
  const chunkIdsBySource = new Map<string, string[]>();
  for (const chunk of chunks) {
    requireText(chunk.chunk_id, "chunk_id");
    requireText(chunk.source_pdf, "chunk source_pdf");
    if (chunkById.has(chunk.chunk_id)) throw new CorpusInputError(`duplicate chunk id ${chunk.chunk_id}`);
    const key = sourceKey(chunk.source_pdf);
    if (!sourceByKey.has(key)) {
      throw new CorpusInputError(`chunk ${chunk.chunk_id} references unknown source PDF ${chunk.source_pdf}`);
    }
    chunkById.set(chunk.chunk_id, chunk);
    const ids = chunkIdsBySource.get(key) ?? [];
    ids.push(chunk.chunk_id);
    chunkIdsBySource.set(key, ids);
  }

  const completedRunsByChunk = new Map<string, Set<string>>();
  for (const run of runs) {
    requireText(run.chunk_id, "run chunk_id");
    requireText(run.run_id, "run_id");
    requireText(run.status, "run status");
    if (!chunkById.has(run.chunk_id)) {
      throw new CorpusInputError(`run ${run.run_id} references unknown chunk ${run.chunk_id}`);
    }
    if (run.status.trim().toLowerCase() !== "completed") continue;
    const ids = completedRunsByChunk.get(run.chunk_id) ?? new Set<string>();
    ids.add(run.run_id);
    completedRunsByChunk.set(run.chunk_id, ids);
  }

  const manifest = [...sourceByKey.entries()]
    .map(([key, source]): CorpusManifestRow => {
      const sourceChunks = [...(chunkIdsBySource.get(key) ?? [])].sort();
      return {
        source_pdf: source.source_pdf,
        sha256: source.sha256,
        chunked: sourceChunks.length > 0,
        chunks: sourceChunks,
        runs_completed: sourceChunks.reduce(
          (total, chunkId) => total + (completedRunsByChunk.get(chunkId)?.size ?? 0),
          0,
        ),
      };
    })
    .sort((left, right) => left.source_pdf.localeCompare(right.source_pdf));

  const gaps: CorpusGap[] = [];
  for (const row of manifest) {
    if (!row.chunked) gaps.push({ kind: "pdf_never_chunked", source_pdf: row.source_pdf });
    for (const chunkId of row.chunks) {
      if ((completedRunsByChunk.get(chunkId)?.size ?? 0) === 0) {
        gaps.push({ kind: "chunk_never_run", source_pdf: row.source_pdf, chunk_id: chunkId });
      }
    }
  }
  return { manifest, gaps };
}

/** Minimal RFC 4180 parser, including quoted newlines from chunk_text. */
export function parseCsvRecords(text: string): Array<Record<string, string>> {
  if (text.length === 0) return [];
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n") {
      record.push(field.replace(/\r$/, ""));
      records.push(record);
      record = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (quoted) throw new CorpusUpstreamError("CSV ended inside a quoted field");
  if (field.length > 0 || record.length > 0) {
    record.push(field.replace(/\r$/, ""));
    records.push(record);
  }
  const header = records.shift();
  if (!header || header.length === 0) return [];
  return records
    .filter((row) => row.some((value) => value.length > 0))
    .map((row, rowIndex) => {
      if (row.length !== header.length) {
        throw new CorpusUpstreamError(`CSV row ${rowIndex + 2} has ${row.length} fields; expected ${header.length}`);
      }
      return Object.fromEntries(header.map((name, columnIndex) => [name, row[columnIndex] ?? ""]));
    });
}

export function parseChunkLogCsv(text: string): ChunkLogRow[] {
  return parseCsvRecords(text).map((row, index) => {
    const chunkId = row.chunk_id ?? row.chunk;
    const source = row.source_pdf ?? row.source_url;
    if (!chunkId || !source) {
      throw new CorpusUpstreamError(`chunk CSV row ${index + 2} lacks chunk_id/chunk or source_pdf/source_url`);
    }
    return { chunk_id: chunkId, source_pdf: source };
  });
}

export function parseRunLogJsonl(text: string): RunLogRow[] {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0).map((line, index) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new CorpusUpstreamError(`run log line ${index + 1} is not valid JSON`);
    }
    if (!value || typeof value !== "object") {
      throw new CorpusUpstreamError(`run log line ${index + 1} is not an object`);
    }
    const row = value as Record<string, unknown>;
    const chunkId = row.chunk_id ?? row.chunk;
    const runId = row.run_id ?? row.runId;
    if (typeof chunkId !== "string" || typeof runId !== "string" || typeof row.status !== "string") {
      throw new CorpusUpstreamError(`run log line ${index + 1} lacks chunk, runId, or status`);
    }
    return { chunk_id: chunkId, run_id: runId, status: row.status };
  });
}

export function loadAgendaSources(directory: string): AgendaSource[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".txt"))
    .sort()
    .map((textName) => {
      const pdfName = `${textName.slice(0, -4)}.pdf`;
      const pdfPath = join(directory, pdfName);
      if (!existsSync(pdfPath)) {
        throw new CorpusInputError(`agenda text ${textName} has no matching source PDF ${pdfName}`);
      }
      const sha256 = createHash("sha256").update(readFileSync(pdfPath)).digest("hex");
      return { source_pdf: pdfName, sha256 };
    });
}

interface CliOptions {
  agendas: string;
  chunks: string;
  runs?: string;
}

function cliOptions(argv: string[]): CliOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new CorpusInputError("usage: corpus-manifest.ts --agendas DIR --chunks CSV [--runs JSONL]");
    }
    values.set(key.slice(2), value);
  }
  const agendas = values.get("agendas");
  const chunks = values.get("chunks");
  if (!agendas || !chunks) {
    throw new CorpusInputError("usage: corpus-manifest.ts --agendas DIR --chunks CSV [--runs JSONL]");
  }
  const runs = values.get("runs");
  return runs ? { agendas, chunks, runs } : { agendas, chunks };
}

function main(argv: string[]): void {
  const options = cliOptions(argv);
  const sources = loadAgendaSources(resolve(options.agendas));
  const chunks = parseChunkLogCsv(readFileSync(resolve(options.chunks), "utf8"));
  const runs = options.runs ? parseRunLogJsonl(readFileSync(resolve(options.runs), "utf8")) : [];
  process.stdout.write(`${JSON.stringify(buildCorpusManifest(sources, chunks, runs), null, 2)}\n`);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) main(process.argv.slice(2));

/**
 * clay-cli.ts — a thin, typed adapter over the `clay` CLI that ships with
 * Clay's agent plugin (github.com/clay-run/agent-plugins).
 *
 *   ┌──────────────┐   argv    ┌───────────────┐  stdout JSON   ┌───────────────┐
 *   │ tool code    │ ────────▶ │ clay <args>   │ ─────────────▶ │ parsed object │
 *   │ (burn/verify)│           │ (spawned)     │  stderr env.   │ or ClayError  │
 *   └──────────────┘           └───────────────┘ ─────────────▶ └───────────────┘
 *          │                                                           ▲
 *          │  mode = "replay" (tests / no workspace attached)          │
 *          └──────────────▶ fixtures/<key>.json ──────────────────────┘
 *
 * Contract (from the plugin's `cli` skill, read 2026-08-22): every command
 * writes machine-readable JSON to stdout on success; on failure it writes a
 * structured envelope `{ "error": { "code", "message", "details"? } }` to
 * stderr and exits non-zero. Exit code 4 means rate-limited and `details`
 * carries `retryAfter` (seconds) plus `limit`, `remaining`, `reset`.
 *
 * Shadow paths handled explicitly: (1) nil/empty args, (2) empty stdout,
 * (3) upstream error envelope / spawn failure / non-JSON output.
 */

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type ClayMode = "live" | "replay";

export interface ClayCliOptions {
  /** "live" spawns the real binary; "replay" reads fixtures/<key>.json. */
  mode?: ClayMode;
  /** Binary name or path. Default "clay". */
  bin?: string;
  /** Directory holding replay fixtures. Default ./fixtures. */
  fixturesDir?: string;
  /** Hard timeout for a live call, ms. Default 60s. */
  timeoutMs?: number;
}

export interface ClayErrorEnvelope {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

export class ClayError extends Error {
  readonly code: string;
  readonly exitCode: number | null;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: string, message: string, exitCode: number | null, details?: Record<string, unknown>) {
    super(message);
    this.name = "ClayError";
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

export class ClayRateLimited extends ClayError {
  readonly retryAfterSec: number;
  constructor(message: string, details: Record<string, unknown> | undefined) {
    super("rate_limited", message, 4, details);
    this.name = "ClayRateLimited";
    const ra = details?.["retryAfter"];
    this.retryAfterSec = typeof ra === "number" && Number.isFinite(ra) ? ra : 0;
  }
}

export class ClayNotInstalled extends ClayError {
  constructor(bin: string) {
    super("not_installed", `'${bin}' is not on PATH. Install the Clay agent plugin and run its setup skill.`, null);
    this.name = "ClayNotInstalled";
  }
}

/** Deterministic fixture key: "tables list --limit 50" -> "tables_list_--limit_50". */
export function fixtureKey(args: ReadonlyArray<string>): string {
  return args
    .map((a) => a.replace(/[^A-Za-z0-9_.=-]+/g, "-"))
    .join("_");
}

function parseEnvelope(text: string): ClayErrorEnvelope | null {
  try {
    const v = JSON.parse(text) as unknown;
    if (v && typeof v === "object" && "error" in v) {
      const e = (v as ClayErrorEnvelope).error;
      if (e && typeof e.code === "string" && typeof e.message === "string") return v as ClayErrorEnvelope;
    }
  } catch {
    /* not JSON */
  }
  return null;
}

/**
 * Run `clay <args>` and return the parsed JSON. Throws ClayError subclasses.
 * In replay mode, reads fixtures/<fixtureKey(args)>.json instead.
 */
export async function runClay<T = unknown>(args: ReadonlyArray<string>, opts: ClayCliOptions = {}): Promise<T> {
  if (!args || args.length === 0) throw new ClayError("bad_args", "runClay: args must be a non-empty list", null);
  const mode: ClayMode = opts.mode ?? (process.env["CLAY_MODE"] === "replay" ? "replay" : "live");
  if (mode === "replay") return readFixture<T>(args, opts.fixturesDir ?? path.resolve("fixtures"));
  return spawnClay<T>(args, opts);
}

async function readFixture<T>(args: ReadonlyArray<string>, dir: string): Promise<T> {
  const file = path.join(dir, `${fixtureKey(args)}.json`);
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new ClayError("fixture_missing", `No fixture for 'clay ${args.join(" ")}' at ${file}`, null);
  }
  if (text.trim().length === 0) throw new ClayError("empty_output", `Fixture ${file} is empty`, null);
  const env = parseEnvelope(text);
  if (env) {
    if (env.error.code === "rate_limited") throw new ClayRateLimited(env.error.message, env.error.details);
    throw new ClayError(env.error.code, env.error.message, 1, env.error.details);
  }
  return JSON.parse(text) as T;
}

function spawnClay<T>(args: ReadonlyArray<string>, opts: ClayCliOptions): Promise<T> {
  const bin = opts.bin ?? "clay";
  const timeoutMs = opts.timeoutMs ?? 60_000;
  return new Promise<T>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(bin, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new ClayError("timeout", `clay ${args.join(" ")} exceeded ${timeoutMs}ms`, null));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err.code === "ENOENT" ? new ClayNotInstalled(bin) : new ClayError("spawn_failed", err.message, null));
    });
    child.on("close", (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (exitCode === 0) {
        if (stdout.trim().length === 0) return reject(new ClayError("empty_output", `clay ${args.join(" ")} returned no output`, 0));
        try {
          return resolve(JSON.parse(stdout) as T);
        } catch {
          return reject(new ClayError("non_json", `clay ${args.join(" ")} wrote non-JSON to stdout`, 0, { stdout: stdout.slice(0, 500) }));
        }
      }
      const env = parseEnvelope(stderr) ?? parseEnvelope(stdout);
      if (exitCode === 4 || env?.error.code === "rate_limited") {
        return reject(new ClayRateLimited(env?.error.message ?? "rate limited", env?.error.details));
      }
      if (env) return reject(new ClayError(env.error.code, env.error.message, exitCode, env.error.details));
      return reject(new ClayError("exit_" + String(exitCode), (stderr || stdout).trim().slice(0, 500) || "clay exited non-zero", exitCode));
    });
  });
}

/* ── Typed wrappers for the commands the tools use ────────────────────── */

/** `clay credits` -> the two budgets (data credits vs. action executions). `actionExecutionBalance` is optional on Clay's side. */
export interface ClayCredits {
  balance: number;
  actionExecutionBalance?: number;
  [k: string]: unknown;
}
export const getCredits = (o?: ClayCliOptions) => runClay<ClayCredits>(["credits"], o);

/** `clay tables list` -> { data: [{ id, name, queryEnabled, ... }], cursor? } */
export interface ClayTableSummary {
  id: string;
  name: string;
  queryEnabled?: boolean;
  workbook?: { id: string; name?: string };
  owner?: { id: number | string; name?: string };
  [k: string]: unknown;
}
export const listTables = (o?: ClayCliOptions) => runClay<{ data: ClayTableSummary[]; cursor?: string }>(["tables", "list"], o);

/** `clay tables get <id>` -> includes rowCount. */
export interface ClayTable extends ClayTableSummary {
  rowCount?: number;
}
export const getTable = (id: string, o?: ClayCliOptions) => runClay<ClayTable>(["tables", "get", id], o);

/** `clay routines get <id>` -> includes estimatedCreditCost { perRun, actionExecution }. */
export interface ClayRoutine {
  id: string;
  name?: string;
  estimatedCreditCost?: { perRun?: number; actionExecution?: number };
  [k: string]: unknown;
}
export const getRoutine = (id: string, o?: ClayCliOptions) => runClay<ClayRoutine>(["routines", "get", id], o);

/** A cell as returned by `clay tables rows list` / `query`: a status plus a value. */
export type ClayCellStatus =
  | "success"
  | "error"
  | "running"
  | "queued"
  | "retry"
  | "rate_limited"
  | "awaiting_callback"
  | "empty";
export interface ClayCell {
  status: ClayCellStatus;
  value?: unknown;
  [k: string]: unknown;
}
export interface ClayRow {
  id: string;
  [fieldIdOrName: string]: unknown;
}
export const listRows = (tableId: string, o?: ClayCliOptions, extra: ReadonlyArray<string> = []) =>
  runClay<{ data: ClayRow[]; cursor?: string }>(["tables", "rows", "list", tableId, ...extra], o);

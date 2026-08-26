/** Pure EB5 balance table and fail-closed note enforcement. */

import { DECIDED_VERDICTS, type DecidedVerdict } from "./evidence.js";

export interface BalanceLedgerRow {
  issuer_owner: string;
  final_verdict: string | null | undefined;
}

export interface BalanceTableRow {
  issuer_owner: string;
  decided: number;
  favorable: number;
  unfavorable: number;
  decided_share: number;
  favorable_share: number;
  unfavorable_share: number;
  needs_balance_note: boolean;
}

export class BalanceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BalanceInputError";
  }
}

export class BalanceNoteRequiredError extends Error {
  readonly missingOwners: string[];
  readonly table: BalanceTableRow[];

  constructor(missingOwners: string[], table: BalanceTableRow[]) {
    super(`balance note required for: ${missingOwners.join(", ")}`);
    this.name = "BalanceNoteRequiredError";
    this.missingOwners = missingOwners;
    this.table = table;
  }
}

function decidedVerdict(value: string | null | undefined): DecidedVerdict | null {
  const normalized = (value ?? "").trim().toUpperCase();
  return (DECIDED_VERDICTS as ReadonlyArray<string>).includes(normalized)
    ? normalized as DecidedVerdict
    : null;
}

export function computeBalanceTable(
  rows: ReadonlyArray<BalanceLedgerRow> | null | undefined,
): BalanceTableRow[] {
  if (!rows) throw new BalanceInputError("ledger rows are required");
  const decided = rows.flatMap((row) => {
    const verdict = decidedVerdict(row.final_verdict);
    if (!verdict) return [];
    if (typeof row.issuer_owner !== "string" || row.issuer_owner.trim().length === 0) {
      throw new BalanceInputError("every decided row must have an issuer_owner");
    }
    return [{ owner: row.issuer_owner.trim(), verdict }];
  });
  if (decided.length === 0) return [];

  const favorableTotal = decided.filter((row) => row.verdict === "SUPPORTED").length;
  const unfavorableTotal = decided.filter(
    (row) => row.verdict === "CONTRADICTED" || row.verdict === "NOT_CHECKABLE",
  ).length;
  const owners = [...new Set(decided.map((row) => row.owner))].sort();
  return owners.map((owner) => {
    const owned = decided.filter((row) => row.owner === owner);
    const favorable = owned.filter((row) => row.verdict === "SUPPORTED").length;
    const unfavorable = owned.filter(
      (row) => row.verdict === "CONTRADICTED" || row.verdict === "NOT_CHECKABLE",
    ).length;
    const decidedShare = owned.length / decided.length;
    const favorableShare = favorableTotal === 0 ? 0 : favorable / favorableTotal;
    const unfavorableShare = unfavorableTotal === 0 ? 0 : unfavorable / unfavorableTotal;
    return {
      issuer_owner: owner,
      decided: owned.length,
      favorable,
      unfavorable,
      decided_share: decidedShare,
      favorable_share: favorableShare,
      unfavorable_share: unfavorableShare,
      needs_balance_note: unfavorableShare > 2 * decidedShare,
    };
  });
}

/** Returns the emitted table, or throws an error carrying that same table. */
export function checkBalance(
  rows: ReadonlyArray<BalanceLedgerRow> | null | undefined,
  notes: Readonly<Record<string, string | null | undefined>> | null | undefined,
): BalanceTableRow[] {
  const table = computeBalanceTable(rows);
  const missingOwners = table
    .filter((row) => row.needs_balance_note)
    .map((row) => row.issuer_owner)
    .filter((owner) => typeof notes?.[owner] !== "string" || notes[owner]!.trim().length === 0);
  if (missingOwners.length > 0) throw new BalanceNoteRequiredError(missingOwners, table);
  return table;
}

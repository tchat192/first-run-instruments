import { describe, expect, it } from "vitest";
import {
  BalanceInputError,
  BalanceNoteRequiredError,
  checkBalance,
  computeBalanceTable,
  type BalanceLedgerRow,
} from "./balance.js";

const rows: BalanceLedgerRow[] = [
  { issuer_owner: "owner_a", final_verdict: "CONTRADICTED" },
  { issuer_owner: "owner_a", final_verdict: "NOT_CHECKABLE" },
  ...Array.from({ length: 8 }, () => ({ issuer_owner: "owner_b", final_verdict: "SUPPORTED" })),
  { issuer_owner: "ignored", final_verdict: "PENDING" },
];

describe("EB5 golden — balance enforcement", () => {
  it("emits per-owner decided, favorable, and unfavorable shares", () => {
    const table = computeBalanceTable(rows);
    expect(table).toEqual([
      {
        issuer_owner: "owner_a",
        decided: 2,
        favorable: 0,
        unfavorable: 2,
        decided_share: 0.2,
        favorable_share: 0,
        unfavorable_share: 1,
        needs_balance_note: true,
      },
      {
        issuer_owner: "owner_b",
        decided: 8,
        favorable: 8,
        unfavorable: 0,
        decided_share: 0.8,
        favorable_share: 1,
        unfavorable_share: 0,
        needs_balance_note: false,
      },
    ]);
  });

  it("fails closed without a written note and carries the emitted table", () => {
    try {
      checkBalance(rows, { owner_a: "   " });
      throw new Error("expected balance enforcement to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(BalanceNoteRequiredError);
      const typed = error as BalanceNoteRequiredError;
      expect(typed.missingOwners).toEqual(["owner_a"]);
      expect(typed.table).toHaveLength(2);
    }
    expect(checkBalance(rows, { owner_a: "Owner A supplies all rows in the opacity sample." }))
      .toHaveLength(2);
  });

  it("handles empty input but rejects nil and missing owners on decided rows", () => {
    expect(computeBalanceTable([])).toEqual([]);
    expect(() => computeBalanceTable(null)).toThrow(BalanceInputError);
    expect(() => computeBalanceTable([{ issuer_owner: "", final_verdict: "PARTIAL" }]))
      .toThrow(BalanceInputError);
  });
});

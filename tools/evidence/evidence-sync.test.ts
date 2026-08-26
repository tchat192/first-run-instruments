import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EVIDENCE_KINDS, EVIDENCE_RULE_IDS } from "./evidence.js";

const doctrine = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "EVIDENCE.md"), "utf8");

describe("EVIDENCE.md ↔ evidence engine sync", () => {
  it("pins exactly EB1–EB5 between doctrine and code", () => {
    const doctrineIds = [...doctrine.matchAll(/^## (EB\d+) /gm)].map((match) => match[1]);
    expect(doctrineIds).toEqual([...EVIDENCE_RULE_IDS]);
  });

  it("pins exactly the four evidence kinds", () => {
    const eb1 = doctrine.slice(doctrine.indexOf("## EB1"), doctrine.indexOf("## EB2"));
    const doctrineKinds = EVIDENCE_KINDS.filter((kind) => eb1.includes(`\`${kind}\``));
    expect(doctrineKinds).toEqual(EVIDENCE_KINDS);
    expect(EVIDENCE_KINDS).toEqual(["html", "pdf_text", "pdf_ocr", "dashboard_capture"]);
  });
});

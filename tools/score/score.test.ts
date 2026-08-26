import { describe, expect, it } from "vitest";
import {
  bandFor, cf5FromVerdict, computeScore, pf1FromResolution, pf2FromEin,
  pf5FromGates, ScoreInputError, WEIGHTS,
  type FactorReading,
} from "./score.js";

const checks = (id: FactorReading["factorId"]): FactorReading => ({ factorId: id, reading: "checks_out" });
const cant = (id: FactorReading["factorId"]): FactorReading => ({ factorId: id, reading: "cant_check" });

describe("bandFor", () => {
  it("70 is PASS, 69 is WATCH, 40 is WATCH, 39 is ACT", () => {
    expect(bandFor(70)).toBe("PASS");
    expect(bandFor(69)).toBe("WATCH");
    expect(bandFor(40)).toBe("WATCH");
    expect(bandFor(39)).toBe("ACT");
  });
  it("rejects NaN", () => {
    expect(() => bandFor(Number.NaN)).toThrow(ScoreInputError);
  });
});

describe("computeScore — claim family", () => {
  it("all factors checks_out → 100, PASS, full coverage, no deficits", () => {
    const s = computeScore(["CF1", "CF2", "CF3", "CF4", "CF5", "CF6"].map((id) => checks(id as FactorReading["factorId"])));
    expect(s.verifiabilityScore).toBe(100);
    expect(s.band).toBe("PASS");
    expect(s.coverage).toBe(1);
    expect(s.opacityShare).toBe(0);
    expect(s.deficits).toEqual([]);
    expect(s.partialGaps).toEqual([]);
  });

  it("opacity counts against the score: page checks pass, all data cant_check → 42 WATCH", () => {
    const s = computeScore([
      checks("CF1"), checks("CF2"), checks("CF3"),
      cant("CF4"), cant("CF5"), cant("CF6"),
    ]);
    // numerator 1+2+2=5 of evaluated 12
    expect(s.verifiabilityScore).toBe(42);
    expect(s.band).toBe("WATCH");
    expect(s.opacityShare).toBeCloseTo(7 / 12, 5);
    expect(s.deficits).toEqual(["CF4", "CF5", "CF6"]);
  });

  it("PARTIAL verdict is half-credit and a partial gap, not a deficit", () => {
    const s = computeScore([cf5FromVerdict("PARTIAL")]);
    expect(s.verifiabilityScore).toBe(50);
    expect(s.band).toBe("WATCH");
    expect(s.deficits).toEqual([]);
    expect(s.partialGaps).toEqual(["CF5"]);
  });

  it("contradicted dataset leaves an otherwise-clean row in WATCH", () => {
    const s = computeScore([
      checks("CF1"), checks("CF2"), checks("CF3"),
      checks("CF4"), cf5FromVerdict("CONTRADICTED"), cant("CF6"),
    ]);
    expect(s.verifiabilityScore).toBe(Math.round((100 * 7) / 12));
    expect(s.band).toBe("WATCH");
    expect(s.deficits).toContain("CF5");
  });

  it("a 100-score row with only one evaluated factor is capped at WATCH", () => {
    const s = computeScore([
      checks("CF2"), { factorId: "CF5", reading: "unknown" },
    ]);
    expect(s.verifiabilityScore).toBe(100);
    expect(s.coverage).toBeCloseTo(2 / 12, 5);
    expect(s.band).toBe("WATCH");
    expect(s.deficits).toEqual([]);
  });

  it("coverage of at least 0.75 with score at least 70 can PASS", () => {
    const s = computeScore([checks("CF1"), checks("CF2"), checks("CF3"), checks("CF5")]);
    expect(s.coverage).toBe(0.75);
    expect(s.verifiabilityScore).toBe(100);
    expect(s.band).toBe("PASS");
  });

  it("all-unknown row scores 0 ACT rather than silently passing", () => {
    const s = computeScore([{ factorId: "CF1", reading: "unknown" }]);
    expect(s.verifiabilityScore).toBe(0);
    expect(s.band).toBe("ACT");
    expect(s.coverage).toBe(0);
  });
});

describe("computeScore — provider family and shadow paths", () => {
  it("notApplicable factors leave both numerator and family weight", () => {
    const s = computeScore([
      checks("PF1"),
      pf2FromEin("government", null, false), // notApplicable
      checks("PF4"), checks("PF5"),
    ]);
    // family weight without PF2: 2+1+2+2 = 7; evaluated 2+2+2=6 (PF3 unread)
    expect(s.familyWeight).toBe(7);
    expect(s.verifiabilityScore).toBe(100);
    expect(s.coverage).toBeCloseTo(6 / 7, 5);
  });

  it("rejects empty, duplicate, mixed-family, and unknown-id input", () => {
    expect(() => computeScore([])).toThrow(ScoreInputError);
    expect(() => computeScore(null)).toThrow(ScoreInputError);
    expect(() => computeScore([checks("CF1"), checks("CF1")])).toThrow(/duplicate/);
    expect(() => computeScore([checks("CF1"), checks("PF1")])).toThrow(/mixed/);
    expect(() => computeScore([{ factorId: "XX" as never, reading: "checks_out" }])).toThrow(/unknown factor/);
  });

  it("rejects notApplicable outside PF2/PF3", () => {
    expect(() => computeScore([{ factorId: "CF1", reading: "unknown", notApplicable: true }])).toThrow(ScoreInputError);
    expect(() => computeScore([{ factorId: "PF4", reading: "unknown", notApplicable: true }])).toThrow(/only allowed on PF2 and PF3/);
  });

  it("rejects halfCredit outside CF5", () => {
    expect(() => computeScore([{ factorId: "CF4", reading: "checks_out", halfCredit: true }])).toThrow(ScoreInputError);
  });
});

describe("reading constructors", () => {
  it("cf5FromVerdict maps the verdict vocabulary per doctrine", () => {
    expect(cf5FromVerdict("SUPPORTED").reading).toBe("checks_out");
    expect(cf5FromVerdict("PARTIAL")).toMatchObject({ reading: "checks_out", halfCredit: true });
    expect(cf5FromVerdict("CONTRADICTED").reading).toBe("doesnt");
    expect(cf5FromVerdict("NOT_CHECKABLE").reading).toBe("cant_check");
    expect(cf5FromVerdict("AMBIGUOUS").reading).toBe("unknown");
    expect(cf5FromVerdict(null).reading).toBe("unknown");
  });

  it("pf1FromResolution excludes NOT_A_PROVIDER loudly", () => {
    expect(pf1FromResolution("RESOLVED").reading).toBe("checks_out");
    expect(pf1FromResolution("UNRESOLVED").reading).toBe("cant_check");
    expect(() => pf1FromResolution("NOT_A_PROVIDER")).toThrow(/excluded/);
  });

  it("pf2FromEin requires a well-formed registry-verified nonprofit EIN", () => {
    expect(pf2FromEin("nonprofit", "95-1716914", true).reading).toBe("checks_out");
    expect(pf2FromEin("nonprofit", "951716914", true).reading).toBe("checks_out");
    expect(pf2FromEin("nonprofit", "95-1716914", false)).toMatchObject({
      reading: "unknown", note: "EIN unverified against registry",
    });
    expect(pf2FromEin("nonprofit", "12345", true).reading).toBe("doesnt");
    expect(pf2FromEin("nonprofit", null, true).reading).toBe("doesnt");
  });

  it("pf2FromEin excludes government/company but keeps missing or unknown org types applicable", () => {
    expect(pf2FromEin("government", null, false)).toMatchObject({ reading: "unknown", notApplicable: true });
    expect(pf2FromEin("company", null, false)).toMatchObject({ reading: "unknown", notApplicable: true });
    for (const orgType of [null, "", "unknown", "other"] as const) {
      const reading = pf2FromEin(orgType, "95-1716914", true);
      expect(reading.reading).toBe("unknown");
      expect(reading.notApplicable).toBeUndefined();
    }
  });

  it("pf5FromGates fails closed on any gate failure and requires non-negative safe integers", () => {
    expect(pf5FromGates(5, 0).reading).toBe("checks_out");
    expect(pf5FromGates(4, 1).reading).toBe("doesnt");
    expect(pf5FromGates(0, 0).reading).toBe("unknown");
    expect(() => pf5FromGates(-1, 0)).toThrow(ScoreInputError);
    for (const bad of [Number.NaN, 0.5, Number.POSITIVE_INFINITY]) {
      expect(() => pf5FromGates(bad, 0)).toThrow(ScoreInputError);
      expect(() => pf5FromGates(0, bad)).toThrow(ScoreInputError);
    }
  });
});

describe("weights stay doctrine-shaped", () => {
  it("CF5 is the heaviest claim factor; PF2 the heaviest provider factor", () => {
    expect(WEIGHTS.CF5).toBeGreaterThan(Math.max(WEIGHTS.CF1, WEIGHTS.CF2, WEIGHTS.CF3, WEIGHTS.CF4, WEIGHTS.CF6));
    expect(WEIGHTS.PF2).toBeGreaterThan(Math.max(WEIGHTS.PF1, WEIGHTS.PF3, WEIGHTS.PF4, WEIGHTS.PF5));
  });
});

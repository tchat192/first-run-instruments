import { describe, expect, it } from "vitest";
import { CROSSWALK, compatible } from "./crosswalk.js";

describe("claim-verb crosswalk", () => {
  it("pins the ten metric families", () => {
    expect(CROSSWALK.metric_families).toEqual([
      "housed",
      "permanently_housed",
      "sheltered",
      "moved_indoors",
      "retained",
      "returned",
      "served",
      "spent",
      "built",
      "other",
    ]);
  });

  it("accepts exact registered equivalence but not the other review bucket", () => {
    expect(compatible("moved_indoors", ["moved_indoors"])).toBe("compatible");
    expect(compatible("spent", ["spent"])).toBe("compatible");
    expect(compatible("other", ["other"])).toBe("needs_review");
  });

  it("enforces each forbidden conflation", () => {
    expect(compatible("moved_indoors", ["housed"])).toBe("incompatible");
    expect(compatible("sheltered", ["permanently_housed"])).toBe("incompatible");
    expect(compatible("served", ["housed"])).toBe("incompatible");
    for (const outcome of [
      "housed", "permanently_housed", "sheltered", "moved_indoors",
      "retained", "returned", "served", "built",
    ]) {
      expect(compatible("spent", [outcome]), `spent vs ${outcome}`).toBe("incompatible");
    }
  });

  it("applies permanently_housed ⊂ housed in one direction only", () => {
    expect(compatible("housed", ["permanently_housed"])).toBe("compatible");
    expect(compatible("permanently_housed", ["housed"])).toBe("incompatible");
  });

  it("sends unknown, empty, and undecided known relationships to review", () => {
    expect(compatible("placed", ["placed"])).toBe("needs_review");
    expect(compatible("housed", ["placements"])).toBe("needs_review");
    expect(compatible("housed", [])).toBe("needs_review");
    expect(compatible(null, null)).toBe("needs_review");
    expect(compatible("returned", ["retained"])).toBe("needs_review");
  });
});

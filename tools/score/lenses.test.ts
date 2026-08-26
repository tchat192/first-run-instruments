import { describe, expect, it } from "vitest";
import { buildLanePrompt, LaneError, LANE_OWNERSHIP, mergeLaneReadings } from "./lenses.js";

describe("mergeLaneReadings", () => {
  it("empty or missing lane results merge to an empty list (deterministic factors may still score)", () => {
    expect(mergeLaneReadings(null)).toEqual([]);
    expect(mergeLaneReadings([])).toEqual([]);
  });

  it("accepts readings a lane owns", () => {
    const merged = mergeLaneReadings([
      { lane: "L-press", readings: [{ factorId: "CF6", reading: "checks_out" }] },
      { lane: "L-data", readings: [{ factorId: "CF4", reading: "checks_out" }, { factorId: "CF5", reading: "cant_check" }] },
    ]);
    expect(merged.map((r) => r.factorId)).toEqual(["CF6", "CF4", "CF5"]);
  });

  it("rejects a reading for a factor the lane does not own", () => {
    expect(() => mergeLaneReadings([
      { lane: "L-press", readings: [{ factorId: "CF5", reading: "checks_out" }] },
    ])).toThrow(/foreign factor CF5/);
  });

  it("rejects a completed lane missing any factor it owns", () => {
    expect(() => mergeLaneReadings([
      { lane: "L-data", readings: [{ factorId: "CF4", reading: "checks_out" }] },
    ])).toThrow(/missing owned factor CF5/);
  });

  it("rejects unknown from a completed lane", () => {
    expect(() => mergeLaneReadings([
      { lane: "L-press", readings: [{ factorId: "CF6", reading: "unknown" }] },
    ])).toThrowError(new LaneError("completed lane returned unknown"));
  });

  it("deep-copies readings so caller mutation cannot alter merged output", () => {
    const original = { factorId: "CF6" as const, reading: "checks_out" as const, note: "original" };
    const merged = mergeLaneReadings([{ lane: "L-press", readings: [original] }]);
    original.note = "mutated";
    expect(merged[0]).toEqual({ factorId: "CF6", reading: "checks_out", note: "original" });
  });

  it("rejects the same factor written twice", () => {
    expect(() => mergeLaneReadings([
      { lane: "L-data", readings: [{ factorId: "CF4", reading: "checks_out" }, { factorId: "CF5", reading: "checks_out" }] },
      { lane: "L-data", readings: [{ factorId: "CF4", reading: "doesnt" }, { factorId: "CF5", reading: "doesnt" }] },
    ])).toThrow(/written by both/);
  });

  it("rejects unknown lanes", () => {
    expect(() => mergeLaneReadings([
      { lane: "L-vibes" as never, readings: [] },
    ])).toThrow(LaneError);
  });
});

describe("buildLanePrompt", () => {
  const ctx = { subject: "TLS placements dropped to 6,590", numbers: "6,590; 10,308", office: "LAHSA" };

  it("press lane forbids official sources and demands the three readings", () => {
    const p = buildLanePrompt("L-press", ctx);
    expect(p).toContain("INDEPENDENT PRESS COVERAGE");
    expect(p).toContain("checks_out | doesnt | cant_check");
    expect(p).toContain("other lanes own those");
  });

  it("data lane pins to the pre-registered dataset list and makes no-mapping cant_check", () => {
    const p = buildLanePrompt("L-data", { ...ctx, datasetIds: "ds_lahsa_kpi, ds_lahsa_pit" });
    expect(p).toContain("ds_lahsa_kpi");
    expect(p).toContain("cant_check, not a license to search elsewhere");
    const noMap = buildLanePrompt("L-data", ctx);
    expect(noMap).toContain("none mapped");
  });

  it("filings lane names ProPublica and the AG registry", () => {
    const p = buildLanePrompt("L-filings", ctx);
    expect(p).toContain("ProPublica");
    expect(p).toContain("Attorney General");
  });

  it("rejects a missing subject", () => {
    expect(() => buildLanePrompt("L-press", { subject: " ", numbers: "", office: "" })).toThrow(LaneError);
  });
});

describe("ownership stays disjoint", () => {
  it("no factor belongs to two lanes", () => {
    const all = Object.values(LANE_OWNERSHIP).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

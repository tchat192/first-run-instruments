import { describe, expect, it } from "vitest";
import {
  deriveOutcome, isOverdue, newRequest, officeStats, recordExtension,
  recordResponse, recordSent, RequestError,
  type Channel, type RequestRecord,
} from "./requests.js";

const draft = (channel: Channel = "cpra", office = "LAHSA", draftedAt = "2026-01-20") =>
  newRequest("req-1", "row-1", office, channel, draftedAt);

const sent = (channel: Channel = "cpra", sentAt = "2026-01-20", office = "LAHSA") =>
  recordSent(draft(channel, office, sentAt), sentAt);

describe("RQ1 and RQ7 — institutional channel records stay pure", () => {
  it("creates an unsent pending draft for each allowed channel", () => {
    for (const channel of ["cpra", "press"] as const) {
      expect(draft(channel)).toMatchObject({
        channel, sentAt: null, dueAt: null, firstResponseAt: null, outcome: "pending",
      });
    }
  });

  it("rejects a channel outside the doctrine vocabulary", () => {
    expect(() => draft("email" as Channel)).toThrow(RequestError);
  });
});

describe("RQ2 — channel clocks", () => {
  it("sets the cpra determination clock to ten calendar days across a month boundary", () => {
    expect(sent("cpra", "2026-01-27").dueAt).toBe("2026-02-06");
  });

  it("sets the press courtesy clock to seven calendar days across a month boundary", () => {
    expect(sent("press", "2026-02-26").dueAt).toBe("2026-03-05");
  });

  it("uses UTC calendar days across a leap-day boundary", () => {
    expect(sent("cpra", "2028-02-24").dueAt).toBe("2028-03-05");
  });
});

describe("RQ2 — cpra extension rules", () => {
  it("adds up to fourteen further calendar days and records the stated reason", () => {
    const extended = recordExtension(sent("cpra", "2026-01-27"), 14, "Consultation with another agency");
    expect(extended).toMatchObject({
      dueAt: "2026-02-06",
      extendedDueAt: "2026-02-20",
      extensionReason: "Consultation with another agency",
    });
  });

  it("rejects a press extension", () => {
    expect(() => recordExtension(sent("press"), 3, "More time")).toThrow(/only cpra/);
  });

  it("rejects extension lengths outside one through fourteen whole days", () => {
    for (const days of [0, 15, 1.5, Number.NaN]) {
      expect(() => recordExtension(sent(), days, "More time")).toThrow(RequestError);
    }
  });

  it("rejects a second extension", () => {
    const once = recordExtension(sent(), 5, "Search volume");
    expect(() => recordExtension(once, 2, "Still searching")).toThrow(/already been extended/);
  });

  it("requires the request to have been sent", () => {
    expect(() => recordExtension(draft(), 5, "Search volume")).toThrow(/must be sent/);
  });

  it("requires a stated reason", () => {
    expect(() => recordExtension(sent(), 5, "  ")).toThrow(RequestError);
  });
});

describe("RQ3 and RQ4 — response outcomes", () => {
  it("records produced, referred, and denied as the only settable outcomes", () => {
    for (const outcome of ["produced", "referred", "denied"] as const) {
      expect(recordResponse(sent(), "2026-01-22", outcome)).toMatchObject({
        firstResponseAt: "2026-01-22", outcome,
      });
    }
  });

  it("rejects attempts to set pending or silence as response outcomes", () => {
    for (const outcome of ["pending", "silence"] as const) {
      expect(() => recordResponse(sent(), "2026-01-22", outcome as never)).toThrow(RequestError);
    }
  });

  it("rejects a second send", () => {
    expect(() => recordSent(sent(), "2026-01-21")).toThrow(/already been sent/);
  });

  it("stamps the first response exactly once", () => {
    const responded = recordResponse(sent(), "2026-01-22", "referred");
    expect(() => recordResponse(responded, "2026-01-23", "produced")).toThrow(/already been recorded/);
  });

  it("derives silence only after the effective due date and does not mutate", () => {
    const record = sent("press", "2026-01-20");
    expect(deriveOutcome(record, "2026-01-27")).toBe("pending");
    expect(deriveOutcome(record, "2026-01-28")).toBe("silence");
    expect(record.outcome).toBe("pending");
  });

  it("honors an extension when deriving silence", () => {
    const record = recordExtension(sent("cpra", "2026-01-20"), 14, "Agency consultation");
    expect(deriveOutcome(record, "2026-02-13")).toBe("pending");
    expect(deriveOutcome(record, "2026-02-14")).toBe("silence");
  });

  it("preserves a stored response outcome after the due date", () => {
    const record = recordResponse(sent("press", "2026-01-20"), "2026-01-21", "denied");
    expect(deriveOutcome(record, "2026-02-20")).toBe("denied");
  });
});

describe("RQ5 — overdue loop condition", () => {
  it("requires sent, pending, and strictly past the effective due date", () => {
    const pending = sent("press", "2026-01-20");
    expect(isOverdue(draft("press"), "2026-02-01")).toBe(false);
    expect(isOverdue(pending, "2026-01-27")).toBe(false);
    expect(isOverdue(pending, "2026-01-28")).toBe(true);
    expect(isOverdue(recordResponse(pending, "2026-01-21", "produced"), "2026-02-01")).toBe(false);
  });
});

describe("RQ6 — office statistics", () => {
  it("computes sent, responded, rate, even-count median, and overdue per office", () => {
    const records = [
      recordResponse(sent("cpra", "2026-01-01"), "2026-01-03", "produced"),
      recordResponse(recordSent(draft("press", "LAHSA", "2026-01-01"), "2026-01-01"), "2026-01-07", "referred"),
      sent("press", "2026-01-01"),
      recordResponse(recordSent(draft("press", "City Clerk", "2026-01-01"), "2026-01-01"), "2026-01-04", "denied"),
    ];
    expect(officeStats(records, "2026-01-09").get("LAHSA")).toEqual({
      sent: 3,
      responded: 2,
      responseRate: 2 / 3,
      medianDaysToFirstResponse: 4,
      overdue: 1,
    });
    expect(officeStats(records, "2026-01-09").get("City Clerk")).toEqual({
      sent: 1,
      responded: 1,
      responseRate: 1,
      medianDaysToFirstResponse: 3,
      overdue: 0,
    });
  });

  it("returns an empty map for empty input", () => {
    expect(officeStats([], "2026-01-01")).toEqual(new Map());
  });

  it("shows an all-silent office as zero response and all overdue", () => {
    const records = [sent("press", "2026-01-01"), sent("cpra", "2026-01-01")];
    expect(officeStats(records, "2026-01-20").get("LAHSA")).toEqual({
      sent: 2,
      responded: 0,
      responseRate: 0,
      medianDaysToFirstResponse: null,
      overdue: 2,
    });
  });

  it("keeps an office with drafts only and avoids division by zero", () => {
    expect(officeStats([draft()], "2026-01-20").get("LAHSA")).toEqual({
      sent: 0,
      responded: 0,
      responseRate: 0,
      medianDaysToFirstResponse: null,
      overdue: 0,
    });
  });
});

describe("request validation and ordering errors", () => {
  it("rejects malformed and impossible ISO dates", () => {
    for (const date of ["2026-1-01", "2026-02-30", "not-a-date"]) {
      expect(() => newRequest("req", "row", "Office", "cpra", date)).toThrow(RequestError);
    }
  });

  it("rejects sending before the draft date", () => {
    expect(() => recordSent(draft("cpra", "LAHSA", "2026-01-20"), "2026-01-19")).toThrow(RequestError);
  });

  it("rejects responses before send and responses on unsent drafts", () => {
    expect(() => recordResponse(sent("cpra", "2026-01-20"), "2026-01-19", "produced")).toThrow(RequestError);
    expect(() => recordResponse(draft(), "2026-01-21", "produced")).toThrow(RequestError);
  });

  it("rejects malformed record clock invariants with the typed error", () => {
    const malformed: RequestRecord = { ...sent(), dueAt: "2026-01-29" };
    expect(() => deriveOutcome(malformed, "2026-02-01")).toThrow(RequestError);
  });

  it("validates the caller-supplied today date even for empty statistics", () => {
    expect(() => officeStats([], "2026-13-01")).toThrow(RequestError);
  });
});

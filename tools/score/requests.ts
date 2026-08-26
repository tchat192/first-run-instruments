/**
 * requests.ts — the public-data request clock and office response statistics.
 *
 *   Source of truth: ./SCORE.md ("The request clock (RQ rules)"). A human
 *   records sends and responses; this module only validates those events,
 *   advances UTC calendar-date clocks, and derives measurements.
 *
 *   No I/O or wall-clock reads here. Shadow paths are explicit: unsent drafts
 *   have no due date; the due day itself is still pending; silence is derived
 *   without mutating the record; offices with no sent requests have a zero
 *   response rate, and offices with no responses have a null median.
 */

export type Channel = "cpra" | "press";

export const CHANNELS: ReadonlyArray<Channel> = ["cpra", "press"];

export type RequestOutcome = "pending" | "produced" | "referred" | "denied" | "silence";

export const REQUEST_OUTCOMES: ReadonlyArray<RequestOutcome> = [
  "pending", "produced", "referred", "denied", "silence",
];

type SettableOutcome = Exclude<RequestOutcome, "pending" | "silence">;

export interface RequestRecord {
  requestId: string;
  rowId: string;
  office: string;
  channel: Channel;
  /** ISO UTC calendar date (YYYY-MM-DD). */
  draftedAt: string;
  sentAt: string | null;
  dueAt: string | null;
  extendedDueAt: string | null;
  extensionReason: string | null;
  firstResponseAt: string | null;
  outcome: RequestOutcome;
}

export interface OfficeStats {
  sent: number;
  responded: number;
  responseRate: number;
  medianDaysToFirstResponse: number | null;
  overdue: number;
}

export class RequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RequestError";
  }
}

const MILLIS_PER_DAY = 86_400_000;
const TERMINAL_OUTCOMES: ReadonlyArray<SettableOutcome> = ["produced", "referred", "denied"];

function requiredText(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new RequestError(`${label} is required`);
  }
  return value;
}

/** Parse a strict YYYY-MM-DD value to its UTC epoch-day number. */
function epochDay(value: string, label: string): number {
  if (typeof value !== "string") throw new RequestError(`${label} must be an ISO date (YYYY-MM-DD)`);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RequestError(`${label} must be an ISO date (YYYY-MM-DD)`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, day);
  if (parsed.getUTCFullYear() !== year
      || parsed.getUTCMonth() !== month - 1
      || parsed.getUTCDate() !== day) {
    throw new RequestError(`${label} must be a valid ISO date (YYYY-MM-DD)`);
  }
  return parsed.getTime() / MILLIS_PER_DAY;
}

function isoDate(day: number): string {
  const date = new Date(day * MILLIS_PER_DAY);
  const year = date.getUTCFullYear();
  if (year < 0 || year > 9999) throw new RequestError("date arithmetic exceeded YYYY-MM-DD range");
  return `${String(year).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function addDays(date: string, days: number, label: string): string {
  return isoDate(epochDay(date, label) + days);
}

function expectedDueAt(channel: Channel, sentAt: string): string {
  return addDays(sentAt, channel === "cpra" ? 10 : 7, "sentAt");
}

function assertRecord(record: RequestRecord | null | undefined): asserts record is RequestRecord {
  if (!record) throw new RequestError("request record is missing");
  requiredText(record.requestId, "requestId");
  requiredText(record.rowId, "rowId");
  requiredText(record.office, "office");
  if (!CHANNELS.includes(record.channel)) throw new RequestError(`invalid channel ${String(record.channel)}`);
  const drafted = epochDay(record.draftedAt, "draftedAt");
  if (!REQUEST_OUTCOMES.includes(record.outcome)) {
    throw new RequestError(`invalid outcome ${String(record.outcome)}`);
  }

  if (record.sentAt === null) {
    if (record.dueAt !== null) throw new RequestError("unsent request cannot have dueAt");
    if (record.extendedDueAt !== null || record.extensionReason !== null) {
      throw new RequestError("unsent request cannot have an extension");
    }
    if (record.firstResponseAt !== null) throw new RequestError("unsent request cannot have a response");
    if (record.outcome !== "pending") throw new RequestError("unsent request must be pending");
    return;
  }

  const sent = epochDay(record.sentAt, "sentAt");
  if (sent < drafted) throw new RequestError("sentAt cannot be before draftedAt");
  if (record.dueAt === null) throw new RequestError("sent request must have dueAt");
  epochDay(record.dueAt, "dueAt");
  if (record.dueAt !== expectedDueAt(record.channel, record.sentAt)) {
    throw new RequestError("dueAt does not match the channel clock");
  }

  const hasExtendedDate = record.extendedDueAt !== null;
  const hasExtensionReason = record.extensionReason !== null;
  if (hasExtendedDate !== hasExtensionReason) {
    throw new RequestError("extension requires both extendedDueAt and extensionReason");
  }
  if (record.extendedDueAt !== null) {
    if (record.channel !== "cpra") throw new RequestError("only cpra requests may be extended");
    requiredText(record.extensionReason!, "extensionReason");
    const extensionDays = epochDay(record.extendedDueAt, "extendedDueAt") - epochDay(record.dueAt, "dueAt");
    if (!Number.isSafeInteger(extensionDays) || extensionDays < 1 || extensionDays > 14) {
      throw new RequestError("cpra extension must be 1 to 14 calendar days");
    }
  }

  if (record.firstResponseAt !== null) {
    const response = epochDay(record.firstResponseAt, "firstResponseAt");
    if (response < sent) throw new RequestError("firstResponseAt cannot be before sentAt");
  }
}

/** Create an unsent request draft. RQ7: this records no send side effect. */
export function newRequest(
  requestId: string,
  rowId: string,
  office: string,
  channel: Channel,
  draftedAt: string,
): RequestRecord {
  const record: RequestRecord = {
    requestId: requiredText(requestId, "requestId"),
    rowId: requiredText(rowId, "rowId"),
    office: requiredText(office, "office"),
    channel,
    draftedAt,
    sentAt: null,
    dueAt: null,
    extendedDueAt: null,
    extensionReason: null,
    firstResponseAt: null,
    outcome: "pending",
  };
  assertRecord(record);
  return record;
}

/** Record the date a human sent the request and start its RQ2 clock. */
export function recordSent(record: RequestRecord | null | undefined, sentDate: string): RequestRecord {
  assertRecord(record);
  if (record.sentAt !== null) throw new RequestError("request has already been sent");
  const sent = epochDay(sentDate, "sentDate");
  if (sent < epochDay(record.draftedAt, "draftedAt")) {
    throw new RequestError("sentDate cannot be before draftedAt");
  }
  return {
    ...record,
    sentAt: sentDate,
    dueAt: expectedDueAt(record.channel, sentDate),
  };
}

/** Record the one agency-issued CPRA extension permitted by RQ2. */
export function recordExtension(
  record: RequestRecord | null | undefined,
  days: number,
  reason: string,
): RequestRecord {
  assertRecord(record);
  if (record.sentAt === null || record.dueAt === null) {
    throw new RequestError("request must be sent before it can be extended");
  }
  if (record.channel !== "cpra") throw new RequestError("only cpra requests may be extended");
  if (record.extendedDueAt !== null || record.extensionReason !== null) {
    throw new RequestError("request has already been extended");
  }
  if (!Number.isSafeInteger(days) || days < 1 || days > 14) {
    throw new RequestError("cpra extension must be 1 to 14 calendar days");
  }
  return {
    ...record,
    extendedDueAt: addDays(record.dueAt, days, "dueAt"),
    extensionReason: requiredText(reason, "extensionReason"),
  };
}

/** Record the first response exactly once and set its allowed RQ3 outcome. */
export function recordResponse(
  record: RequestRecord | null | undefined,
  date: string,
  outcome: SettableOutcome,
): RequestRecord {
  assertRecord(record);
  if (record.sentAt === null) throw new RequestError("request must be sent before a response can be recorded");
  if (record.firstResponseAt !== null) throw new RequestError("first response has already been recorded");
  if (!TERMINAL_OUTCOMES.includes(outcome)) {
    throw new RequestError(`response outcome must be produced, referred, or denied (received ${String(outcome)})`);
  }
  const response = epochDay(date, "responseDate");
  if (response < epochDay(record.sentAt, "sentAt")) {
    throw new RequestError("responseDate cannot be before sentAt");
  }
  return { ...record, firstResponseAt: date, outcome };
}

/** RQ3: derive silence after the effective due date without mutating the record. */
export function deriveOutcome(record: RequestRecord | null | undefined, today: string): RequestOutcome {
  assertRecord(record);
  const todayDay = epochDay(today, "today");
  if (record.outcome === "pending" && record.sentAt !== null && record.dueAt !== null) {
    const effectiveDue = record.extendedDueAt ?? record.dueAt;
    if (todayDay > epochDay(effectiveDue, "effectiveDueAt")) return "silence";
  }
  return record.outcome;
}

/** RQ5 loop condition: sent, stored pending, and strictly past effective due. */
export function isOverdue(record: RequestRecord | null | undefined, today: string): boolean {
  assertRecord(record);
  const todayDay = epochDay(today, "today");
  if (record.sentAt === null || record.dueAt === null || record.outcome !== "pending") return false;
  return todayDay > epochDay(record.extendedDueAt ?? record.dueAt, "effectiveDueAt");
}

function median(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Aggregate the RQ6 measurements by office. */
export function officeStats(
  records: ReadonlyArray<RequestRecord>,
  today: string,
): Map<string, OfficeStats> {
  epochDay(today, "today");
  if (!Array.isArray(records)) throw new RequestError("request records must be an array");

  const accumulators = new Map<string, OfficeStats & { responseDays: number[] }>();
  for (const record of records) {
    assertRecord(record);
    let stats = accumulators.get(record.office);
    if (!stats) {
      stats = {
        sent: 0,
        responded: 0,
        responseRate: 0,
        medianDaysToFirstResponse: null,
        overdue: 0,
        responseDays: [],
      };
      accumulators.set(record.office, stats);
    }
    if (record.sentAt === null) continue;
    stats.sent += 1;
    if (TERMINAL_OUTCOMES.includes(record.outcome as SettableOutcome)) stats.responded += 1;
    if (record.firstResponseAt !== null) {
      stats.responseDays.push(epochDay(record.firstResponseAt, "firstResponseAt") - epochDay(record.sentAt, "sentAt"));
    }
    if (isOverdue(record, today)) stats.overdue += 1;
  }

  const result = new Map<string, OfficeStats>();
  for (const [office, stats] of accumulators) {
    result.set(office, {
      sent: stats.sent,
      responded: stats.responded,
      responseRate: stats.sent === 0 ? 0 : stats.responded / stats.sent,
      medianDaysToFirstResponse: median(stats.responseDays),
      overdue: stats.overdue,
    });
  }
  return result;
}

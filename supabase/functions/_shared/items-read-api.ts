/**
 * Read-only Personal Access Token REST JSON API for BabiTk items.
 *
 * Security invariants:
 * - Read-only: only GET (and OPTIONS for CORS) are accepted; all mutating methods return 405.
 * - Authenticated via Authorization: Bearer <PAT> hashed with SHA-256 against personal_access_tokens.
 * - Every query is strictly scoped to the resolved token owner's user_id.
 * - No tokens, hashes, or service_role keys are ever returned or logged.
 */

import {
  PAT_SCOPE_READ_ITEMS,
  evaluateTokenRateLimit,
  extractBearerToken,
  sha256Hex,
  type PersonalAccessTokenAuthRecord,
} from "./personal-access-tokens.ts";

export const READ_API_DEFAULT_TIMEZONE = "Asia/Jerusalem";
export const READ_API_DEFAULT_LIMIT = 100;
export const READ_API_MAX_LIMIT = 500;

export type ReadApiColumn = "notebook" | "tasks" | "knowledge";
export type ReadApiRecurrenceRule = "daily" | "weekly" | "monthly" | "weekdays";

export interface StoredMindtaskerItemRow {
  id: string;
  user_id: string;
  title: string;
  content: string;
  is_actionable: boolean;
  status: "inbox" | "pending" | "completed" | "snoozed_archive";
  due_date: string | null;
  completed_at: string | null;
  calendar_event_id: string | null;
  tags: string[] | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ReadApiChecklistEntry {
  id: string;
  text: string;
  done: boolean;
  position: number;
}

export interface ReadApiItem {
  id: string;
  column: ReadApiColumn;
  is_dated_notebook_item: boolean;
  type: "task" | "note";
  title: string;
  content: string;
  checklist: ReadApiChecklistEntry[];
  tags: string[];
  priority: "high" | "normal";
  status: "inbox" | "pending" | "completed" | "snoozed_archive";
  archived: boolean;
  completed_at: string | null;
  due_at: string | null;
  due_date: string | null;
  due_time: string | null;
  timezone: string;
  due_interpretation: {
    source: "due_date" | "analysis.target_at" | "analysis.notify_at" | null;
    raw_stored_due_date: string | null;
    analysis_target_at: string | null;
    analysis_notify_at: string | null;
    stored_utc: string | null;
    zoned_iso: string | null;
    timezone: string;
    utc_offset: string | null;
  };
  recurrence: {
    rule: ReadApiRecurrenceRule | null;
    weekdays_definition: string | null;
    next_due_at: string | null;
    occurrence_date: string | null;
    is_recurring_instance: boolean;
  };
  reminder: {
    active: boolean;
    when: string | null;
    disabled: boolean;
    sent: boolean;
  };
  created_at: string;
  updated_at: string;
  google_calendar_event_id: string | null;
}

export interface ItemsReadApiStore {
  findTokenByHash(tokenHash: string): Promise<PersonalAccessTokenAuthRecord | null>;
  saveTokenUsage(tokenId: string, requestTimestamps: string[], lastUsedAt: string): Promise<void>;
  listUserItems(userId: string): Promise<StoredMindtaskerItemRow[]>;
  getUserItemById(userId: string, itemId: string): Promise<StoredMindtaskerItemRow | null>;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store",
};

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const WEEKDAY_SHORT: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function isValidYmd(ymd: string): boolean {
  const match = ymd.match(YMD_RE);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

export function getZonedPartsSafe(date: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "0";

  const rawHour = Number(get("hour"));
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: WEEKDAY_SHORT[get("weekday")] ?? 0,
  };
}

export function getUtcOffsetString(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts(date);

  const raw = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = raw.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/);
  if (!match) return "+00:00";

  const sign = match[1]!.startsWith("-") ? "-" : "+";
  const hourNum = Math.abs(Number.parseInt(match[1]!, 10));
  const minutes = match[2] ?? "00";
  return `${sign}${pad2(hourNum)}:${minutes}`;
}

export function formatIsoWithOffset(date: Date, timeZone: string): string {
  const p = getZonedPartsSafe(date, timeZone);
  const offset = getUtcOffsetString(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${offset}`;
}

export function zonedYmd(date: Date, timeZone: string): string {
  const p = getZonedPartsSafe(date, timeZone);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

export function zonedLocalToDate(
  parts: { year: number; month: number; day: number; hour: number; minute: number; second?: number },
  timeZone: string,
): Date {
  const second = parts.second ?? 0;
  let ts = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, second);

  for (let i = 0; i < 4; i += 1) {
    const got = getZonedPartsSafe(new Date(ts), timeZone);
    const diffMs =
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, second) -
      Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second);
    if (diffMs === 0) break;
    ts += diffMs;
  }

  return new Date(ts);
}

function daysInUtcMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function ymdDiffDays(fromYmd: string, toYmd: string): number {
  const from = Date.parse(`${fromYmd}T12:00:00Z`);
  const to = Date.parse(`${toYmd}T12:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86_400_000);
}

/** Israeli weekdays: Sunday (0) through Thursday (4). */
function isIsraeliWeekdayYmd(ymd: string): boolean {
  const weekday = new Date(`${ymd}T12:00:00Z`).getUTCDay();
  return weekday >= 0 && weekday <= 4;
}

/**
 * Matches BabiTk's calendar view expansion (`web/src/lib/task-calendar.ts`):
 * - daily: every civil day
 * - weekdays: Sunday–Thursday (Israel workweek), even if stored due_date already advanced to next occurrence
 * - weekly: every 7 days matching seedYmd's weekday
 * - monthly: same day-of-month as seedYmd (clamped to the target month's last day)
 */
export function doesRecurrenceOccurOnDate(
  seedYmd: string,
  recurrence: ReadApiRecurrenceRule,
  targetYmd: string,
): boolean {
  switch (recurrence) {
    case "daily":
      return true;
    case "weekdays":
      return isIsraeliWeekdayYmd(targetYmd);
    case "weekly": {
      const diff = ymdDiffDays(seedYmd, targetYmd);
      return ((diff % 7) + 7) % 7 === 0;
    }
    case "monthly": {
      const seedDay = Number(seedYmd.slice(8, 10));
      const targetYear = Number(targetYmd.slice(0, 4));
      const targetMonth = Number(targetYmd.slice(5, 7));
      const targetDay = Number(targetYmd.slice(8, 10));
      const clampedDay = Math.min(seedDay, daysInUtcMonth(targetYear, targetMonth));
      return targetDay === clampedDay;
    }
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function extractAnalysisTimes(metadata: Record<string, unknown> | null): {
  targetAt: string | null;
  notifyAt: string | null;
} {
  const analysis = asObject(metadata?.analysis);
  const targetAt =
    typeof analysis?.target_at === "string" && analysis.target_at.trim().length > 0
      ? analysis.target_at.trim()
      : null;
  const notifyAt =
    typeof analysis?.notify_at === "string" && analysis.notify_at.trim().length > 0
      ? analysis.notify_at.trim()
      : null;
  return { targetAt, notifyAt };
}

function resolveStoredDueSource(row: StoredMindtaskerItemRow): {
  iso: string | null;
  source: "due_date" | "analysis.target_at" | "analysis.notify_at" | null;
  rawDueDate: string | null;
  analysisTargetAt: string | null;
  analysisNotifyAt: string | null;
} {
  const rawDueDate =
    typeof row.due_date === "string" && row.due_date.trim().length > 0 ? row.due_date.trim() : null;
  const { targetAt, notifyAt } = extractAnalysisTimes(row.metadata);

  if (rawDueDate && Number.isFinite(Date.parse(rawDueDate))) {
    return {
      iso: rawDueDate,
      source: "due_date",
      rawDueDate,
      analysisTargetAt: targetAt,
      analysisNotifyAt: notifyAt,
    };
  }
  if (targetAt && Number.isFinite(Date.parse(targetAt))) {
    return {
      iso: targetAt,
      source: "analysis.target_at",
      rawDueDate,
      analysisTargetAt: targetAt,
      analysisNotifyAt: notifyAt,
    };
  }
  if (notifyAt && Number.isFinite(Date.parse(notifyAt))) {
    return {
      iso: notifyAt,
      source: "analysis.notify_at",
      rawDueDate,
      analysisTargetAt: targetAt,
      analysisNotifyAt: notifyAt,
    };
  }
  return {
    iso: null,
    source: null,
    rawDueDate,
    analysisTargetAt: targetAt,
    analysisNotifyAt: notifyAt,
  };
}

function extractRecurrenceRule(metadata: Record<string, unknown> | null): ReadApiRecurrenceRule | null {
  const value = metadata?.reminder_recurrence;
  if (value === "daily" || value === "weekly" || value === "monthly" || value === "weekdays") {
    return value;
  }
  return null;
}

function extractChecklist(metadata: Record<string, unknown> | null): ReadApiChecklistEntry[] {
  const raw = metadata?.checklist;
  if (!Array.isArray(raw)) return [];
  const entries: ReadApiChecklistEntry[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const rec = asObject(raw[i]);
    if (!rec) continue;
    const text = typeof rec.text === "string" ? rec.text : "";
    if (text.trim().length === 0) continue;
    entries.push({
      id: typeof rec.id === "string" && rec.id.length > 0 ? rec.id : `chk-${i}`,
      text,
      done: rec.done === true,
      position: entries.length,
    });
  }
  return entries;
}

function deriveColumn(row: StoredMindtaskerItemRow): ReadApiColumn {
  if (row.status === "inbox") return "notebook";
  return row.is_actionable ? "tasks" : "knowledge";
}

function resolveReminder(
  row: StoredMindtaskerItemRow,
  timeZone: string,
  analysisNotifyAt: string | null,
): ReadApiItem["reminder"] {
  const meta = row.metadata;
  const disabled = meta?.reminder_disabled === true;
  const sent = meta?.reminder_sent === true;
  const rawWhen = row.is_actionable
    ? (analysisNotifyAt ?? row.due_date ?? null)
    : (row.due_date ?? analysisNotifyAt ?? null);
  const parsedMs = rawWhen ? Date.parse(rawWhen) : Number.NaN;
  const whenIso = Number.isFinite(parsedMs) ? formatIsoWithOffset(new Date(parsedMs), timeZone) : null;
  const isOpen = !row.deleted_at && (row.status === "inbox" || row.status === "pending");
  const active = isOpen && !disabled && !sent && whenIso !== null;
  return {
    active,
    when: whenIso,
    disabled,
    sent,
  };
}

export function serializeReadApiItem(
  row: StoredMindtaskerItemRow,
  timeZone: string,
  options?: { occurrenceDateYmd?: string; isRecurringInstance?: boolean },
): ReadApiItem {
  const column = deriveColumn(row);
  const dueInfo = resolveStoredDueSource(row);
  const recurrenceRule = extractRecurrenceRule(row.metadata);

  let storedDateObj: Date | null = null;
  if (dueInfo.iso) {
    const parsed = Date.parse(dueInfo.iso);
    if (Number.isFinite(parsed)) storedDateObj = new Date(parsed);
  }

  let effectiveDateObj = storedDateObj;
  let occurrenceDate: string | null = storedDateObj ? zonedYmd(storedDateObj, timeZone) : null;

  if (storedDateObj && options?.occurrenceDateYmd) {
    const [year, month, day] = options.occurrenceDateYmd.split("-").map(Number);
    const storedParts = getZonedPartsSafe(storedDateObj, timeZone);
    effectiveDateObj = zonedLocalToDate(
      {
        year: year!,
        month: month!,
        day: day!,
        hour: storedParts.hour,
        minute: storedParts.minute,
        second: storedParts.second,
      },
      timeZone,
    );
    occurrenceDate = options.occurrenceDateYmd;
  }

  const effectiveParts = effectiveDateObj ? getZonedPartsSafe(effectiveDateObj, timeZone) : null;
  const dueAt = effectiveDateObj ? formatIsoWithOffset(effectiveDateObj, timeZone) : null;
  const dueDateYmd = effectiveParts
    ? `${effectiveParts.year}-${pad2(effectiveParts.month)}-${pad2(effectiveParts.day)}`
    : null;
  const dueTimeHm = effectiveParts
    ? `${pad2(effectiveParts.hour)}:${pad2(effectiveParts.minute)}`
    : null;

  const storedZonedIso = storedDateObj ? formatIsoWithOffset(storedDateObj, timeZone) : null;
  const storedUtc = storedDateObj ? storedDateObj.toISOString() : null;
  const storedOffset = storedDateObj ? getUtcOffsetString(storedDateObj, timeZone) : null;

  const tags = Array.isArray(row.tags)
    ? row.tags.filter((tag): tag is string => typeof tag === "string")
    : [];

  return {
    id: row.id,
    column,
    is_dated_notebook_item: column === "notebook" && storedDateObj !== null,
    type: row.is_actionable ? "task" : "note",
    title: row.title,
    content: row.content ?? "",
    checklist: extractChecklist(row.metadata),
    tags,
    priority: row.metadata?.priority === true ? "high" : "normal",
    status: row.status,
    archived: row.status === "snoozed_archive",
    completed_at: row.completed_at ?? null,
    due_at: dueAt,
    due_date: dueDateYmd,
    due_time: dueTimeHm,
    timezone: timeZone,
    due_interpretation: {
      source: dueInfo.source,
      raw_stored_due_date: dueInfo.rawDueDate,
      analysis_target_at: dueInfo.analysisTargetAt,
      analysis_notify_at: dueInfo.analysisNotifyAt,
      stored_utc: storedUtc,
      zoned_iso: storedZonedIso,
      timezone: timeZone,
      utc_offset: storedOffset,
    },
    recurrence: {
      rule: recurrenceRule,
      weekdays_definition: recurrenceRule === "weekdays" ? "Sun-Thu (Israel)" : null,
      next_due_at: recurrenceRule ? storedZonedIso : null,
      occurrence_date: occurrenceDate,
      is_recurring_instance: Boolean(options?.isRecurringInstance),
    },
    reminder: resolveReminder(row, timeZone, dueInfo.analysisNotifyAt),
    created_at: row.created_at,
    updated_at: row.updated_at,
    google_calendar_event_id: row.calendar_event_id ?? null,
  };
}

function normalizePath(pathname: string): string {
  let clean = pathname.replace(/\/+$/, "") || "/";
  clean = clean.replace(/^\/functions\/v1\/items-read-api(?=\/|$)/, "");
  clean = clean.replace(/^\/items-read-api(?=\/|$)/, "");
  return clean || "/";
}

function parseLimit(raw: string | null): { ok: true; limit: number } | { ok: false } {
  if (raw === null || raw === "") return { ok: true, limit: READ_API_DEFAULT_LIMIT };
  if (!/^\d+$/.test(raw)) return { ok: false };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > READ_API_MAX_LIMIT) return { ok: false };
  return { ok: true, limit: n };
}

function encodeCursor(offset: number): string {
  return btoa(JSON.stringify({ o: offset }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

function decodeCursor(raw: string | null): { ok: true; offset: number } | { ok: false } {
  if (raw === null || raw === "") return { ok: true, offset: 0 };
  try {
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (raw.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded)) as { o?: unknown };
    if (typeof parsed.o !== "number" || !Number.isInteger(parsed.o) || parsed.o < 0) {
      return { ok: false };
    }
    return { ok: true, offset: parsed.o };
  } catch {
    return { ok: false };
  }
}

function parseBoolParam(raw: string | null): boolean {
  return raw === "true" || raw === "1";
}

function sortReadItemsChronologically(items: ReadApiItem[]): ReadApiItem[] {
  return [...items].sort((a, b) => {
    const aMs = a.due_at ? Date.parse(a.due_at) : Number.MAX_SAFE_INTEGER;
    const bMs = b.due_at ? Date.parse(b.due_at) : Number.MAX_SAFE_INTEGER;
    if (aMs !== bMs) return aMs - bMs;
    return a.id.localeCompare(b.id);
  });
}

function paginate<T>(
  list: T[],
  offset: number,
  limit: number,
): { page: T[]; nextCursor: string | null } {
  const page = list.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const nextCursor = nextOffset < list.length ? encodeCursor(nextOffset) : null;
  return { page, nextCursor };
}

export async function handleItemsReadApi(
  req: Request,
  store: ItemsReadApiStore,
  now = new Date(),
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // Strictly read-only: reject every mutating or non-GET HTTP method.
  if (req.method !== "GET") {
    return jsonResponse(
      {
        ok: false,
        error: "method_not_allowed",
        message: "Read-only API: write methods are not permitted.",
      },
      405,
      { Allow: "GET, OPTIONS" },
    );
  }

  const url = new URL(req.url);
  const route = normalizePath(url.pathname);

  // Public health endpoint — zero user data, no auth required.
  if (route === "/health") {
    return jsonResponse({
      ok: true,
      service: "babitk-items-read-api",
      version: "v1",
    });
  }

  // All /v1/* endpoints require a valid, non-revoked, non-expired read-only PAT.
  const bearer = extractBearerToken(req.headers.get("Authorization"));
  if (!bearer) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const tokenHash = await sha256Hex(bearer);
  const tokenRecord = await store.findTokenByHash(tokenHash);
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  if (
    !tokenRecord ||
    tokenRecord.revokedAt !== null ||
    tokenRecord.scope !== PAT_SCOPE_READ_ITEMS ||
    (tokenRecord.expiresAt !== null && Date.parse(tokenRecord.expiresAt) <= nowMs)
  ) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  const rate = evaluateTokenRateLimit(tokenRecord.requestTimestamps, nowMs);
  if (!rate.allowed) {
    return jsonResponse(
      {
        ok: false,
        error: "rate_limited",
        retry_after_seconds: rate.retryAfterSeconds,
      },
      429,
      { "Retry-After": String(rate.retryAfterSeconds) },
    );
  }

  await store.saveTokenUsage(tokenRecord.id, rate.nextTimestamps, nowIso);

  const timeZone = url.searchParams.get("timezone")?.trim() || READ_API_DEFAULT_TIMEZONE;
  if (!isValidTimeZone(timeZone)) {
    return jsonResponse({ ok: false, error: "invalid_timezone" }, 400);
  }

  // GET /v1/items?date=YYYY-MM-DD&timezone=Asia/Jerusalem
  if (route === "/v1/items") {
    const dateParam = url.searchParams.get("date")?.trim() ?? "";
    if (!isValidYmd(dateParam)) {
      return jsonResponse(
        { ok: false, error: "invalid_date", message: "date query parameter must be YYYY-MM-DD." },
        400,
      );
    }

    const limitParsed = parseLimit(url.searchParams.get("limit"));
    if (!limitParsed.ok) {
      return jsonResponse(
        { ok: false, error: "invalid_limit", message: `limit must be 1..${READ_API_MAX_LIMIT}.` },
        400,
      );
    }
    const cursorParsed = decodeCursor(url.searchParams.get("cursor"));
    if (!cursorParsed.ok) {
      return jsonResponse({ ok: false, error: "invalid_cursor" }, 400);
    }

    const includeCompleted = parseBoolParam(url.searchParams.get("include_completed"));
    const includeArchived = parseBoolParam(url.searchParams.get("include_archived"));

    const rows = await store.listUserItems(tokenRecord.userId);
    const matched: ReadApiItem[] = [];

    for (const row of rows) {
      if (row.user_id !== tokenRecord.userId) continue;
      if (row.deleted_at) continue;
      if (!includeCompleted && (row.status === "completed" || row.completed_at !== null)) continue;
      if (!includeArchived && row.status === "snoozed_archive") continue;

      const dueInfo = resolveStoredDueSource(row);
      if (!dueInfo.iso) continue;
      const seedMs = Date.parse(dueInfo.iso);
      if (!Number.isFinite(seedMs)) continue;

      const seedYmd = zonedYmd(new Date(seedMs), timeZone);
      const recurrenceRule = extractRecurrenceRule(row.metadata);

      if (recurrenceRule) {
        if (!doesRecurrenceOccurOnDate(seedYmd, recurrenceRule, dateParam)) continue;
        matched.push(
          serializeReadApiItem(row, timeZone, {
            occurrenceDateYmd: dateParam,
            isRecurringInstance: true,
          }),
        );
      } else if (seedYmd === dateParam) {
        matched.push(
          serializeReadApiItem(row, timeZone, {
            occurrenceDateYmd: dateParam,
            isRecurringInstance: false,
          }),
        );
      }
    }

    const sorted = sortReadItemsChronologically(matched);
    const { page, nextCursor } = paginate(sorted, cursorParsed.offset, limitParsed.limit);

    return jsonResponse({
      ok: true,
      date: dateParam,
      timezone: timeZone,
      count: page.length,
      total_count: sorted.length,
      next_cursor: nextCursor,
      items: page,
    });
  }

  // GET /v1/items/overdue?before=YYYY-MM-DD&timezone=Asia/Jerusalem
  if (route === "/v1/items/overdue") {
    const beforeParam = url.searchParams.get("before")?.trim() ?? "";
    if (!isValidYmd(beforeParam)) {
      return jsonResponse(
        { ok: false, error: "invalid_before", message: "before query parameter must be YYYY-MM-DD." },
        400,
      );
    }

    const limitParsed = parseLimit(url.searchParams.get("limit"));
    if (!limitParsed.ok) {
      return jsonResponse(
        { ok: false, error: "invalid_limit", message: `limit must be 1..${READ_API_MAX_LIMIT}.` },
        400,
      );
    }
    const cursorParsed = decodeCursor(url.searchParams.get("cursor"));
    if (!cursorParsed.ok) {
      return jsonResponse({ ok: false, error: "invalid_cursor" }, 400);
    }

    const rows = await store.listUserItems(tokenRecord.userId);
    const overdue: ReadApiItem[] = [];

    for (const row of rows) {
      if (row.user_id !== tokenRecord.userId) continue;
      if (row.deleted_at) continue;
      // Strictly active items from the tasks column (not inbox/notebook, not knowledge, not completed, not archived).
      if (row.status !== "pending" || !row.is_actionable || row.completed_at !== null) continue;

      const dueInfo = resolveStoredDueSource(row);
      if (!dueInfo.iso) continue;
      const seedMs = Date.parse(dueInfo.iso);
      if (!Number.isFinite(seedMs)) continue;

      const seedYmd = zonedYmd(new Date(seedMs), timeZone);
      // Strictly before `before` (excluding `before` itself).
      if (seedYmd < beforeParam) {
        overdue.push(serializeReadApiItem(row, timeZone));
      }
    }

    const sorted = sortReadItemsChronologically(overdue);
    const { page, nextCursor } = paginate(sorted, cursorParsed.offset, limitParsed.limit);

    return jsonResponse({
      ok: true,
      before: beforeParam,
      timezone: timeZone,
      count: page.length,
      total_count: sorted.length,
      next_cursor: nextCursor,
      items: page,
    });
  }

  // GET /v1/items/{id}
  const singleMatch = route.match(/^\/v1\/items\/([^/]+)$/);
  if (singleMatch) {
    const itemId = decodeURIComponent(singleMatch[1]!);
    if (!UUID_RE.test(itemId)) {
      return jsonResponse({ ok: false, error: "not_found" }, 404);
    }
    const row = await store.getUserItemById(tokenRecord.userId, itemId);
    if (!row || row.user_id !== tokenRecord.userId || row.deleted_at) {
      return jsonResponse({ ok: false, error: "not_found" }, 404);
    }
    return jsonResponse({
      ok: true,
      timezone: timeZone,
      item: serializeReadApiItem(row, timeZone),
    });
  }

  return jsonResponse({ ok: false, error: "not_found" }, 404);
}

import { getZonedParts, zonedLocalToIso } from "../../../shared/ingest/timezone.ts";
import type { MindtaskerItem } from "../types";
import {
  TASK_CALENDAR_TZ,
  addDaysYmd,
  calendarItemDueIso,
  isCalendarRecurringItem,
  taskCalendarDayKey,
} from "./task-calendar.ts";

/**
 * Web calendar view (Phase 2): long-press a task row in «יומן» and drop it on a
 * day cell to reschedule. Pure helpers — DOM wiring lives in
 * hooks/useCalendarDateDrag.ts and components/TaskMonthCalendar.tsx.
 */
export const CALENDAR_DAY_ATTR = "data-babitk-calendar-day";
export const CALENDAR_NAV_ATTR = "data-babitk-calendar-nav";
export const CALENDAR_NAV_HOVER_MS = 650;
export const CALENDAR_RESCHEDULE_UNDO_MS = 5000;

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export type CalendarNavDirection = "prev" | "next";

export function calendarNavDelta(nav: CalendarNavDirection): -1 | 1 {
  return nav === "prev" ? -1 : 1;
}

export function daysBetweenYmd(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split("-").map(Number);
  const [ty, tm, td] = toYmd.split("-").map(Number);
  const from = Date.UTC(fy!, fm! - 1, fd!);
  const to = Date.UTC(ty!, tm! - 1, td!);
  return Math.round((to - from) / 86_400_000);
}

/** "2026-12-28" → "28.12" */
export function formatYmdDdMm(ymd: string): string {
  return YMD_RE.test(ymd) ? ymd.slice(8, 10) + "." + ymd.slice(5, 7) : ymd;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Jerusalem wall-clock "HH:MM" of an ISO instant. */
export function jerusalemClock(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = getZonedParts(new Date(ms), TASK_CALENDAR_TZ);
  return pad2(parts.hour % 24) + ":" + pad2(parts.minute);
}

/**
 * Move an ISO instant to targetYmd keeping its Asia/Jerusalem wall-clock time.
 * Uses the zoned conversion (DST-safe), never a fixed UTC offset.
 */
export function moveIsoToYmdKeepingJerusalemTime(iso: string, targetYmd: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || !YMD_RE.test(targetYmd)) return null;
  const parts = getZonedParts(new Date(ms), TASK_CALENDAR_TZ);
  const [year, month, day] = targetYmd.split("-").map(Number);
  if (!year || !month || !day) return null;
  return zonedLocalToIso(
    { year, month, day, hour: parts.hour % 24, minute: parts.minute, second: parts.second },
    TASK_CALENDAR_TZ,
  );
}

export type CalendarReschedulePlan =
  | { kind: "noop"; reason: "same-day" | "no-date" | "invalid-target" }
  | {
      kind: "move";
      targetYmd: string;
      anchorTargetYmd: string;
      dueIso: string;
      recurring: boolean;
    };

/**
 * Plan dropping a task (shown on occurrenceYmd) onto targetYmd.
 * - Non-recurring: due moves to targetYmd, same Jerusalem time.
 * - Recurring: the series anchor shifts by the same number of days, so the
 *   dragged occurrence lands on targetYmd and the repeat pattern is kept.
 * The caller saves plan.dueIso through buildManualReminderPatch (marks
 * reminder_manual, keeps recurrence), exactly like the snooze / edit flows.
 */
export function planCalendarReschedule(
  item: MindtaskerItem,
  occurrenceYmd: string,
  targetYmd: string,
): CalendarReschedulePlan {
  if (!YMD_RE.test(targetYmd) || !YMD_RE.test(occurrenceYmd)) {
    return { kind: "noop", reason: "invalid-target" };
  }
  const dueIso = calendarItemDueIso(item) ?? item.due_date ?? null;
  if (!dueIso) return { kind: "noop", reason: "no-date" };
  if (occurrenceYmd === targetYmd) return { kind: "noop", reason: "same-day" };

  const recurring = isCalendarRecurringItem(item);
  const anchorYmd = taskCalendarDayKey(dueIso) ?? occurrenceYmd;
  const anchorTargetYmd = recurring
    ? addDaysYmd(anchorYmd, daysBetweenYmd(occurrenceYmd, targetYmd))
    : targetYmd;
  const nextDue = moveIsoToYmdKeepingJerusalemTime(dueIso, anchorTargetYmd);
  if (!nextDue) return { kind: "noop", reason: "invalid-target" };
  return { kind: "move", targetYmd, anchorTargetYmd, dueIso: nextDue, recurring };
}

export type CalendarRescheduleSnapshot = {
  id: string;
  title: string;
  due_date: string | null;
  metadata: Record<string, unknown> | null;
};

export function snapshotCalendarReschedule(item: MindtaskerItem): CalendarRescheduleSnapshot {
  return {
    id: item.id,
    title: item.title,
    due_date: item.due_date ?? null,
    metadata: item.metadata ? { ...item.metadata } : (item.metadata ?? null),
  };
}

/** Exact previous due_date + metadata; due_date included so Google Calendar re-syncs. */
export function buildCalendarUndoPatch(
  snapshot: CalendarRescheduleSnapshot,
): Record<string, unknown> {
  return {
    due_date: snapshot.due_date,
    metadata: snapshot.metadata ? { ...snapshot.metadata } : snapshot.metadata,
    last_interacted_at: new Date().toISOString(),
  };
}

/** "הועבר ל־28.12" / recurring: "הועבר ל־28.12 (סדרה חוזרת)" */
export function calendarRescheduleToastText(targetYmd: string, recurring: boolean): string {
  return "הועבר ל־" + formatYmdDdMm(targetYmd) + (recurring ? " (סדרה חוזרת)" : "");
}

/** Ghost badge: "→ 28.12 · 10:30" (or just the date when no time is known). */
export function calendarDropPreviewText(targetYmd: string, timeLabel: string | null): string {
  return "→ " + formatYmdDdMm(targetYmd) + (timeLabel ? " · " + timeLabel : "");
}

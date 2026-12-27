import { getZonedParts, zonedLocalToIso } from "../../../shared/ingest/timezone.ts";
import type { MindtaskerItem } from "./supabase";
import { BOARD_TAB_LABELS } from "./board-labels.ts";
import type { DashboardColumn } from "./item-columns.ts";
import {
  TASK_CALENDAR_TZ,
  addDaysYmd,
  calendarItemDueIso,
  isCalendarRecurringItem,
  taskCalendarDayKey,
} from "./task-calendar.ts";

/**
 * Android app (Phase 4): long-press (450ms) lifts a card into a floating ghost.
 * - Release without moving → existing «העברה לבורד» sheet (unchanged fallback).
 * - Move and drop on another board tab → move to that board.
 * - In «יומן», move and drop on a day cell → reschedule to that day.
 * Pure helpers — gesture wiring lives in components/BoardDrag.tsx.
 */
export const MOBILE_DRAG_LONG_PRESS_MS = 450;
/** Max finger travel (px) under which a release counts as "did not move". */
export const MOBILE_DRAG_MOVE_THRESHOLD_PX = 12;
export const MOBILE_DRAG_NAV_HOVER_MS = 650;
export const MOBILE_DRAG_UNDO_MS = 5000;

export type DragRect = { x: number; y: number; width: number; height: number };

export type MobileDropTarget =
  | { kind: "tab"; column: DashboardColumn; rect: DragRect }
  | { kind: "day"; ymd: string; rect: DragRect }
  | { kind: "nav"; nav: "prev" | "next"; rect: DragRect };

export function pointInRect(x: number, y: number, rect: DragRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}

/** Target under the finger. Tabs win over days/nav if rectangles ever overlap. */
export function hitTestDropTargets(
  x: number,
  y: number,
  targets: readonly MobileDropTarget[],
): MobileDropTarget | null {
  let fallback: MobileDropTarget | null = null;
  for (const target of targets) {
    if (!pointInRect(x, y, target.rect)) continue;
    if (target.kind === "tab") return target;
    if (!fallback) fallback = target;
  }
  return fallback;
}

export function dragDistance(startX: number, startY: number, x: number, y: number): number {
  const dx = x - startX;
  const dy = y - startY;
  return Math.sqrt(dx * dx + dy * dy);
}

export type MobileDragRelease =
  | { kind: "sheet" }
  | { kind: "cancel" }
  | { kind: "move-board"; column: DashboardColumn }
  | { kind: "reschedule"; ymd: string };

/**
 * Decide what a release does.
 * - cancelled gesture → nothing
 * - another board's tab → move there
 * - day cell (calendar drag only) → reschedule (same day is a no-op later)
 * - otherwise, never moved ≥ threshold → open the move sheet (today's behavior)
 * - otherwise (moved, no valid target / own tab / nav button) → cancel
 */
export function resolveMobileDragRelease(input: {
  cancelled: boolean;
  maxDisplacement: number;
  hit: MobileDropTarget | null;
  sourceColumn: DashboardColumn | null;
  calendarDrag: boolean;
  thresholdPx?: number;
}): MobileDragRelease {
  if (input.cancelled) return { kind: "cancel" };
  const hit = input.hit;
  if (hit?.kind === "tab" && hit.column !== input.sourceColumn) {
    return { kind: "move-board", column: hit.column };
  }
  if (hit?.kind === "day" && input.calendarDrag) {
    return { kind: "reschedule", ymd: hit.ymd };
  }
  const threshold = input.thresholdPx ?? MOBILE_DRAG_MOVE_THRESHOLD_PX;
  if (input.maxDisplacement < threshold) return { kind: "sheet" };
  return { kind: "cancel" };
}

/** Month-nav hover: fire after ~650ms on the same nav button, repeat while held. */
export function navHoverShouldFire(
  hoveredSinceMs: number | null,
  nowMs: number,
  hoverMs = MOBILE_DRAG_NAV_HOVER_MS,
): boolean {
  return hoveredSinceMs !== null && nowMs - hoveredSinceMs >= hoverMs;
}

export function calendarNavDelta(nav: "prev" | "next"): -1 | 1 {
  return nav === "prev" ? -1 : 1;
}

// ---- Board move undo -------------------------------------------------------

export type MobileMoveSnapshot = {
  id: string;
  title: string;
  status: MindtaskerItem["status"];
  is_actionable: boolean;
  due_date: string | null;
  completed_at: string | null;
  metadata: Record<string, unknown> | null;
  sort_order: number;
};

export function snapshotMobileMove(item: MindtaskerItem): MobileMoveSnapshot {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    is_actionable: item.is_actionable,
    due_date: item.due_date ?? null,
    completed_at: item.completed_at ?? null,
    metadata: item.metadata ? { ...item.metadata } : (item.metadata ?? null),
    sort_order: item.sort_order ?? 0,
  };
}

/** Exact previous board fields; due_date/is_actionable included so Google Calendar re-syncs. */
export function buildMobileMoveUndoPatch(snapshot: MobileMoveSnapshot): Partial<MindtaskerItem> {
  return {
    status: snapshot.status,
    is_actionable: snapshot.is_actionable,
    due_date: snapshot.due_date,
    completed_at: snapshot.completed_at,
    metadata: snapshot.metadata ? { ...snapshot.metadata } : snapshot.metadata,
    sort_order: snapshot.sort_order,
    last_interacted_at: new Date().toISOString(),
  };
}

export function boardMoveToastText(column: DashboardColumn): string {
  return `הועבר ל«${BOARD_TAB_LABELS[column]}»`;
}

// ---- Calendar reschedule (same rules as web Phase 2) ------------------------

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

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

/** Move an ISO instant to targetYmd keeping its Asia/Jerusalem wall-clock time (DST-safe). */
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
 * - Non-recurring: due moves to targetYmd, same Jerusalem time.
 * - Recurring: the series anchor shifts by the same day delta, so the dragged
 *   occurrence lands on targetYmd and the repeat pattern is kept.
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

export function buildCalendarUndoPatch(
  snapshot: CalendarRescheduleSnapshot,
): Partial<MindtaskerItem> {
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

/** Ghost badge: "→ 28.12 · 10:30"; 00:00 (date-only storage) shows the date alone. */
export function calendarDropPreviewText(targetYmd: string, clock: string | null): string {
  const time = clock && clock !== "00:00" ? clock : null;
  return "→ " + formatYmdDdMm(targetYmd) + (time ? " · " + time : "");
}

/** Ghost badge for a hovered board tab. */
export function boardDropPreviewText(column: DashboardColumn): string {
  return "→ " + BOARD_TAB_LABELS[column];
}

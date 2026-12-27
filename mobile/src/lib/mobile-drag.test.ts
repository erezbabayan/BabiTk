import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MOBILE_DRAG_LONG_PRESS_MS,
  MOBILE_DRAG_MOVE_THRESHOLD_PX,
  MOBILE_DRAG_NAV_HOVER_MS,
  MOBILE_DRAG_UNDO_MS,
  boardDropPreviewText,
  boardMoveToastText,
  buildCalendarUndoPatch,
  buildMobileMoveUndoPatch,
  calendarDropPreviewText,
  calendarNavDelta,
  calendarRescheduleToastText,
  dragDistance,
  hitTestDropTargets,
  jerusalemClock,
  moveIsoToYmdKeepingJerusalemTime,
  navHoverShouldFire,
  planCalendarReschedule,
  pointInRect,
  resolveMobileDragRelease,
  snapshotCalendarReschedule,
  snapshotMobileMove,
  type MobileDropTarget,
} from "./mobile-drag.ts";
import { buildColumnMovePatch, getItemColumn } from "./item-columns.ts";
import { getZonedParts } from "../../../shared/ingest/timezone.ts";
import type { MindtaskerItem } from "./supabase";

function item(overrides: Partial<MindtaskerItem> = {}): MindtaskerItem {
  return {
    id: "a",
    title: "להתקשר לרואה חשבון",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: "2026-12-27T08:30:00.000Z", // 10:30 Israel
    completed_at: null,
    tags: [],
    metadata: { reminder_manual: true },
    sort_order: 20,
    ...overrides,
  };
}

function jerusalem(iso: string): string {
  const p = getZonedParts(new Date(iso), "Asia/Jerusalem");
  const pad = (n: number) => String(n).padStart(2, "0");
  return p.year + "-" + pad(p.month) + "-" + pad(p.day) + " " + pad(p.hour % 24) + ":" + pad(p.minute);
}

const rect = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height });

describe("mobile drag constants", () => {
  it("keeps the existing 450ms long-press, 12px move threshold, 650ms nav hover, 5s undo", () => {
    assert.equal(MOBILE_DRAG_LONG_PRESS_MS, 450);
    assert.equal(MOBILE_DRAG_MOVE_THRESHOLD_PX, 12);
    assert.equal(MOBILE_DRAG_NAV_HOVER_MS, 650);
    assert.equal(MOBILE_DRAG_UNDO_MS, 5000);
  });
});

describe("rect hit-testing", () => {
  const targets: MobileDropTarget[] = [
    { kind: "tab", column: "inbox", rect: rect(220, 100) },
    { kind: "tab", column: "today", rect: rect(110, 100) },
    { kind: "tab", column: "notes", rect: rect(0, 100) },
    { kind: "day", ymd: "2026-12-28", rect: rect(0, 200, 50, 50) },
    { kind: "nav", nav: "prev", rect: rect(300, 160, 40, 40) },
  ];

  it("point inside / outside / edges", () => {
    assert.equal(pointInRect(10, 10, rect(0, 0, 20, 20)), true);
    assert.equal(pointInRect(20, 20, rect(0, 0, 20, 20)), true);
    assert.equal(pointInRect(21, 10, rect(0, 0, 20, 20)), false);
    assert.equal(pointInRect(5, 5, rect(0, 0, 0, 0)), false);
  });

  it("finds tabs (RTL positions), day cells and nav buttons", () => {
    assert.deepEqual(hitTestDropTargets(250, 120, targets)?.kind, "tab");
    assert.equal((hitTestDropTargets(250, 120, targets) as { column: string }).column, "inbox");
    assert.equal((hitTestDropTargets(30, 120, targets) as { column: string }).column, "notes");
    assert.equal((hitTestDropTargets(20, 220, targets) as { ymd: string }).ymd, "2026-12-28");
    assert.equal((hitTestDropTargets(310, 170, targets) as { nav: string }).nav, "prev");
  });

  it("returns null outside every target", () => {
    assert.equal(hitTestDropTargets(500, 500, targets), null);
    assert.equal(hitTestDropTargets(10, 10, []), null);
  });

  it("tab wins when rectangles overlap", () => {
    const overlap: MobileDropTarget[] = [
      { kind: "day", ymd: "2026-12-28", rect: rect(0, 0, 100, 100) },
      { kind: "tab", column: "notes", rect: rect(0, 0, 100, 100) },
    ];
    assert.equal(hitTestDropTargets(10, 10, overlap)?.kind, "tab");
  });
});

describe("release: sheet fallback vs drag", () => {
  it("release without moving opens the existing move sheet", () => {
    assert.deepEqual(
      resolveMobileDragRelease({ cancelled: false, maxDisplacement: 3, hit: null, sourceColumn: "today", calendarDrag: false }),
      { kind: "sheet" },
    );
    assert.equal(dragDistance(0, 0, 6, 8), 10);
  });

  it("moved and released outside targets cancels (no sheet)", () => {
    assert.deepEqual(
      resolveMobileDragRelease({ cancelled: false, maxDisplacement: 80, hit: null, sourceColumn: "today", calendarDrag: false }),
      { kind: "cancel" },
    );
  });

  it("drop on another tab moves; drop on own tab cancels when moved, sheet when not moved", () => {
    assert.deepEqual(
      resolveMobileDragRelease({
        cancelled: false,
        maxDisplacement: 200,
        hit: { kind: "tab", column: "notes", rect: rect(0, 0) },
        sourceColumn: "today",
        calendarDrag: false,
      }),
      { kind: "move-board", column: "notes" },
    );
    assert.deepEqual(
      resolveMobileDragRelease({
        cancelled: false,
        maxDisplacement: 200,
        hit: { kind: "tab", column: "today", rect: rect(0, 0) },
        sourceColumn: "today",
        calendarDrag: false,
      }),
      { kind: "cancel" },
    );
  });

  it("calendar: day cell reschedules only for calendar drags; nav button never drops", () => {
    const day: MobileDropTarget = { kind: "day", ymd: "2026-12-28", rect: rect(0, 0) };
    assert.deepEqual(
      resolveMobileDragRelease({ cancelled: false, maxDisplacement: 90, hit: day, sourceColumn: "today", calendarDrag: true }),
      { kind: "reschedule", ymd: "2026-12-28" },
    );
    assert.deepEqual(
      resolveMobileDragRelease({ cancelled: false, maxDisplacement: 90, hit: day, sourceColumn: "today", calendarDrag: false }),
      { kind: "cancel" },
    );
    assert.deepEqual(
      resolveMobileDragRelease({
        cancelled: false,
        maxDisplacement: 90,
        hit: { kind: "nav", nav: "next", rect: rect(0, 0) },
        sourceColumn: "today",
        calendarDrag: true,
      }),
      { kind: "cancel" },
    );
  });

  it("calendar drag can still drop on a board tab", () => {
    assert.deepEqual(
      resolveMobileDragRelease({
        cancelled: false,
        maxDisplacement: 300,
        hit: { kind: "tab", column: "inbox", rect: rect(0, 0) },
        sourceColumn: "today",
        calendarDrag: true,
      }),
      { kind: "move-board", column: "inbox" },
    );
  });

  it("cancelled gesture does nothing", () => {
    assert.deepEqual(
      resolveMobileDragRelease({ cancelled: true, maxDisplacement: 0, hit: null, sourceColumn: "today", calendarDrag: false }),
      { kind: "cancel" },
    );
  });
});

describe("month nav hover", () => {
  it("fires only after ~650ms on the nav button", () => {
    assert.equal(navHoverShouldFire(null, 5000), false);
    assert.equal(navHoverShouldFire(1000, 1600), false);
    assert.equal(navHoverShouldFire(1000, 1650), true);
    assert.equal(calendarNavDelta("prev"), -1);
    assert.equal(calendarNavDelta("next"), 1);
  });
});

describe("calendar reschedule date math (Asia/Jerusalem)", () => {
  it("moves to the target day and keeps the Israel wall-clock time", () => {
    const next = moveIsoToYmdKeepingJerusalemTime("2026-12-27T08:30:00.000Z", "2026-12-28");
    assert.equal(jerusalem(next!), "2026-12-28 10:30");
  });

  it("keeps 10:30 across the spring DST change (March 2026)", () => {
    const src = "2026-03-25T08:30:00.000Z";
    assert.equal(jerusalem(src), "2026-03-25 10:30");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2026-03-30");
    assert.equal(jerusalem(next!), "2026-03-30 10:30");
  });

  it("keeps 10:30 across the autumn DST change (October 2026)", () => {
    const src = "2026-10-22T07:30:00.000Z";
    assert.equal(jerusalem(src), "2026-10-22 10:30");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2026-10-27");
    assert.equal(jerusalem(next!), "2026-10-27 10:30");
  });

  it("late-evening Israel time stays on the target Israel day", () => {
    const src = "2026-12-27T21:30:00.000Z"; // 23:30 Israel
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2027-01-02");
    assert.equal(jerusalem(next!), "2027-01-02 23:30");
  });

  it("a 00:00 (date-only style) task stays at 00:00", () => {
    const src = "2026-12-26T22:00:00.000Z";
    assert.equal(jerusalem(src), "2026-12-27 00:00");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2027-01-03");
    assert.equal(jerusalem(next!), "2027-01-03 00:00");
    assert.equal(jerusalemClock(src), "00:00");
  });
});

describe("planCalendarReschedule", () => {
  it("plans a move to another day, including a greyed adjacent-month cell", () => {
    const plan = planCalendarReschedule(item(), "2026-12-27", "2027-01-02");
    assert.equal(plan.kind, "move");
    if (plan.kind === "move") {
      assert.equal(jerusalem(plan.dueIso), "2027-01-02 10:30");
      assert.equal(plan.recurring, false);
    }
  });

  it("same-day drop and invalid target are no-ops", () => {
    assert.deepEqual(planCalendarReschedule(item(), "2026-12-27", "2026-12-27"), { kind: "noop", reason: "same-day" });
    assert.deepEqual(planCalendarReschedule(item(), "2026-12-27", "bad"), { kind: "noop", reason: "invalid-target" });
  });

  it("recurring series: anchor shifts by the same day delta as the dragged occurrence", () => {
    const weekly = item({
      due_date: "2026-12-06T16:00:00.000Z",
      metadata: { reminder_manual: true, reminder_recurrence: "weekly" },
    });
    const plan = planCalendarReschedule(weekly, "2026-12-27", "2026-12-29");
    assert.equal(plan.kind, "move");
    if (plan.kind === "move") {
      assert.equal(plan.recurring, true);
      assert.equal(jerusalem(plan.dueIso), "2026-12-08 18:00");
    }
  });
});

describe("undo snapshots", () => {
  it("board move undo restores exact previous board fields", () => {
    const task = item({ metadata: { reminder_manual: true, reminder_recurrence: "weekly" } });
    const snapshot = snapshotMobileMove(task);
    const moved = { ...task, ...buildColumnMovePatch("notes", task.metadata) } as MindtaskerItem;
    assert.equal(getItemColumn(moved), "notes");
    const patch = buildMobileMoveUndoPatch(snapshot);
    const restored = { ...moved, ...patch } as MindtaskerItem;
    assert.equal(restored.status, "pending");
    assert.equal(restored.is_actionable, true);
    assert.equal(restored.due_date, task.due_date);
    assert.equal(restored.completed_at, null);
    assert.deepEqual(restored.metadata, { reminder_manual: true, reminder_recurrence: "weekly" });
    assert.equal(restored.sort_order, 20);
    assert.equal(getItemColumn(restored), "today");
  });

  it("calendar undo restores exact previous due_date and metadata", () => {
    const task = item({ metadata: { reminder_manual: true, a: 1 } });
    const snapshot = snapshotCalendarReschedule(task);
    (task.metadata as Record<string, unknown>).a = 2;
    const patch = buildCalendarUndoPatch(snapshot);
    assert.equal(patch.due_date, "2026-12-27T08:30:00.000Z");
    assert.deepEqual(patch.metadata, { reminder_manual: true, a: 1 });
  });

  it("Hebrew labels", () => {
    assert.equal(boardMoveToastText("notes"), "הועבר ל«הערות»");
    assert.equal(boardDropPreviewText("inbox"), "→ המחברת");
    assert.equal(calendarRescheduleToastText("2026-12-28", false), "הועבר ל־28.12");
    assert.equal(calendarRescheduleToastText("2026-12-28", true), "הועבר ל־28.12 (סדרה חוזרת)");
    assert.equal(calendarDropPreviewText("2026-12-28", "10:30"), "→ 28.12 · 10:30");
    assert.equal(calendarDropPreviewText("2026-12-28", "00:00"), "→ 28.12");
  });
});

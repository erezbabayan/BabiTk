import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CALENDAR_NAV_HOVER_MS,
  CALENDAR_RESCHEDULE_UNDO_MS,
  buildCalendarUndoPatch,
  calendarDropPreviewText,
  calendarNavDelta,
  calendarRescheduleToastText,
  daysBetweenYmd,
  jerusalemClock,
  moveIsoToYmdKeepingJerusalemTime,
  planCalendarReschedule,
  snapshotCalendarReschedule,
} from "./calendar-date-drag.ts";
import {
  canStartCalendarDrag,
  isCalendarDragIgnoredTarget,
} from "../hooks/useCalendarDateDrag.ts";
import { LONG_PRESS_DRAG_MS, movedBeyondDrift } from "./long-press-drag.ts";
import { getZonedParts } from "../../../shared/ingest/timezone.ts";
import type { MindtaskerItem } from "../types.ts";

function item(overrides: Partial<MindtaskerItem> = {}): MindtaskerItem {
  return {
    id: "t1",
    user_id: "u",
    source_material_id: null,
    title: "להתקשר לרואה חשבון",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: "2026-12-27T07:30:00.000Z", // 09:30 Israel (winter, UTC+2)
    completed_at: null,
    tags: [],
    metadata: { reminder_manual: true },
    sort_order: 10,
    last_interacted_at: "2026-12-20T00:00:00.000Z",
    created_at: "2026-12-20T00:00:00.000Z",
    updated_at: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

function jerusalem(iso: string) {
  const p = getZonedParts(new Date(iso), "Asia/Jerusalem");
  const pad = (n: number) => String(n).padStart(2, "0");
  return pad(p.year) + "-" + pad(p.month) + "-" + pad(p.day) + " " + pad(p.hour % 24) + ":" + pad(p.minute);
}

function fakeTarget(matches: string[], selfCalendarRow = false): EventTarget {
  return {
    closest(selector: string) {
      const parts = selector.split(",").map((p) => p.trim());
      const hit = matches.some((m) => parts.includes(m));
      if (!hit) return null;
      return {
        hasAttribute: (name: string) => selfCalendarRow && name === "data-babitk-calendar-task",
      };
    },
  } as unknown as EventTarget;
}
// instanceof HTMLElement is used in the helper; emulate with a prototype trick.
function htmlLikeTarget(matches: string[], selfCalendarRow = false): EventTarget {
  const t = fakeTarget(matches, selfCalendarRow) as unknown as { closest: (s: string) => unknown };
  const found = t.closest("button");
  if (found && typeof HTMLElement !== "undefined") Object.setPrototypeOf(found, HTMLElement.prototype);
  return t as unknown as EventTarget;
}

describe("calendar reschedule date math (Asia/Jerusalem)", () => {
  it("moves to the target day and keeps the Israel wall-clock time", () => {
    const next = moveIsoToYmdKeepingJerusalemTime("2026-12-27T07:30:00.000Z", "2026-12-28");
    assert.ok(next);
    assert.equal(jerusalem(next!), "2026-12-28 09:30");
  });

  it("keeps 10:30 across the spring DST change (March 2026)", () => {
    // 2026-03-26 10:30 IST (UTC+2) → after DST starts on 2026-03-27 Israel is UTC+3.
    const src = "2026-03-26T08:30:00.000Z";
    assert.equal(jerusalem(src), "2026-03-26 10:30");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2026-03-29");
    assert.equal(jerusalem(next!), "2026-03-29 10:30");
    assert.equal(new Date(next!).toISOString(), "2026-03-29T07:30:00.000Z");
  });

  it("keeps 10:30 across the autumn DST change (October 2026)", () => {
    const src = "2026-10-22T07:30:00.000Z"; // 10:30 IDT
    assert.equal(jerusalem(src), "2026-10-22 10:30");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2026-10-27");
    assert.equal(jerusalem(next!), "2026-10-27 10:30");
    assert.equal(new Date(next!).toISOString(), "2026-10-27T08:30:00.000Z");
  });

  it("late-evening Israel time stays on the target Israel day (no UTC day slip)", () => {
    const src = "2026-12-27T21:30:00.000Z"; // 23:30 Israel on 27.12
    assert.equal(jerusalem(src), "2026-12-27 23:30");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2026-12-31");
    assert.equal(jerusalem(next!), "2026-12-31 23:30");
  });

  it("a 00:00 (date-only style) task stays at 00:00 on the target day", () => {
    const src = "2026-12-26T22:00:00.000Z"; // 00:00 Israel on 27.12
    assert.equal(jerusalem(src), "2026-12-27 00:00");
    const next = moveIsoToYmdKeepingJerusalemTime(src, "2027-01-03");
    assert.equal(jerusalem(next!), "2027-01-03 00:00");
  });

  it("rejects invalid targets", () => {
    assert.equal(moveIsoToYmdKeepingJerusalemTime("2026-12-27T07:30:00.000Z", "bad"), null);
  });
});

describe("planCalendarReschedule", () => {
  it("plans a move to another day with the same time", () => {
    const plan = planCalendarReschedule(item(), "2026-12-27", "2026-12-28");
    assert.equal(plan.kind, "move");
    if (plan.kind !== "move") return;
    assert.equal(jerusalem(plan.dueIso), "2026-12-28 09:30");
    assert.equal(plan.recurring, false);
  });

  it("same-day drop is a no-op", () => {
    assert.deepEqual(planCalendarReschedule(item(), "2026-12-27", "2026-12-27"), {
      kind: "noop",
      reason: "same-day",
    });
  });

  it("drop on a greyed adjacent-month cell (cross-month) works", () => {
    const plan = planCalendarReschedule(item({ due_date: "2026-12-31T07:30:00.000Z" }), "2026-12-31", "2027-01-02");
    assert.equal(plan.kind, "move");
    if (plan.kind !== "move") return;
    assert.equal(jerusalem(plan.dueIso), "2027-01-02 09:30");
  });

  it("task without any date is a no-op", () => {
    const plan = planCalendarReschedule(item({ due_date: null, metadata: {} }), "2026-12-27", "2026-12-28");
    assert.equal(plan.kind, "noop");
  });

  it("recurring series: anchor shifts by the same day delta as the dragged occurrence", () => {
    const weekly = item({
      due_date: "2026-12-06T16:00:00.000Z", // anchor Sunday 06.12 18:00 Israel
      metadata: { reminder_recurrence: "weekly" },
    });
    // Drag the 27.12 occurrence onto 29.12 (+2 days) → anchor 06.12 → 08.12, 18:00 kept.
    const plan = planCalendarReschedule(weekly, "2026-12-27", "2026-12-29");
    assert.equal(plan.kind, "move");
    if (plan.kind !== "move") return;
    assert.equal(plan.recurring, true);
    assert.equal(plan.anchorTargetYmd, "2026-12-08");
    assert.equal(jerusalem(plan.dueIso), "2026-12-08 18:00");
  });

  it("recurring series dragged backwards across a month boundary", () => {
    const daily = item({
      due_date: "2026-12-01T06:00:00.000Z",
      metadata: { reminder_recurrence: "daily" },
    });
    const plan = planCalendarReschedule(daily, "2027-01-02", "2026-12-30");
    assert.equal(plan.kind, "move");
    if (plan.kind !== "move") return;
    assert.equal(daysBetweenYmd("2027-01-02", "2026-12-30"), -3);
    assert.equal(jerusalem(plan.dueIso), "2026-11-28 08:00");
  });
});

describe("undo snapshot", () => {
  it("restores exact previous due_date and metadata", () => {
    const task = item({ metadata: { reminder_manual: false, reminder_recurrence: "weekly", x: 1 } });
    const snap = snapshotCalendarReschedule(task);
    (task.metadata as Record<string, unknown>).x = 2;
    const patch = buildCalendarUndoPatch(snap);
    assert.equal(patch.due_date, "2026-12-27T07:30:00.000Z");
    assert.deepEqual(patch.metadata, { reminder_manual: false, reminder_recurrence: "weekly", x: 1 });
  });

  it("restores a null due_date when the task had none stored", () => {
    const patch = buildCalendarUndoPatch(snapshotCalendarReschedule(item({ due_date: null, metadata: null })));
    assert.equal(patch.due_date, null);
    assert.equal(patch.metadata, null);
  });
});

describe("labels, nav hover and gesture thresholds", () => {
  it("toast and preview texts", () => {
    assert.equal(calendarRescheduleToastText("2026-12-28", false), "הועבר ל־28.12");
    assert.equal(calendarRescheduleToastText("2026-12-28", true), "הועבר ל־28.12 (סדרה חוזרת)");
    assert.equal(calendarDropPreviewText("2026-12-28", "10:30"), "→ 28.12 · 10:30");
    assert.equal(calendarDropPreviewText("2026-12-28", null), "→ 28.12");
    assert.equal(jerusalemClock("2026-12-27T08:30:00.000Z"), "10:30");
  });

  it("month nav hover: 650ms, prev = -1, next = +1, undo toast 5s, hold 400ms", () => {
    assert.equal(CALENDAR_NAV_HOVER_MS, 650);
    assert.equal(calendarNavDelta("prev"), -1);
    assert.equal(calendarNavDelta("next"), 1);
    assert.equal(CALENDAR_RESCHEDULE_UNDO_MS, 5000);
    assert.equal(LONG_PRESS_DRAG_MS, 400);
    assert.equal(movedBeyondDrift(0, 0, 6, 5), false);
    assert.equal(movedBeyondDrift(0, 0, 0, 9), true);
  });

  it("start eligibility: mouse/pen primary and touch allowed; right click and disabled blocked", () => {
    const body = fakeTarget([]);
    assert.equal(canStartCalendarDrag({ enabled: true, button: 0, pointerType: "mouse", target: body }), true);
    assert.equal(canStartCalendarDrag({ enabled: true, button: 0, pointerType: "pen", target: body }), true);
    assert.equal(canStartCalendarDrag({ enabled: true, button: 0, pointerType: "touch", target: body }), true);
    assert.equal(canStartCalendarDrag({ enabled: true, button: 2, pointerType: "mouse", target: body }), false);
    assert.equal(canStartCalendarDrag({ enabled: false, button: 0, pointerType: "mouse", target: body }), false);
    assert.equal(
      canStartCalendarDrag({ enabled: true, button: 0, pointerType: "touch", isPrimary: false, target: body }),
      false,
    );
  });

  it("interactive children are excluded, but the task row button itself is allowed", () => {
    if (typeof HTMLElement === "undefined") {
      (globalThis as Record<string, unknown>).HTMLElement = class {};
    }
    assert.equal(isCalendarDragIgnoredTarget(htmlLikeTarget(["button"])), true);
    assert.equal(isCalendarDragIgnoredTarget(htmlLikeTarget(["a"])), true);
    assert.equal(isCalendarDragIgnoredTarget(htmlLikeTarget(["input"])), true);
    assert.equal(isCalendarDragIgnoredTarget(htmlLikeTarget(["button"], true)), false);
    assert.equal(isCalendarDragIgnoredTarget(fakeTarget([])), false);
  });
});

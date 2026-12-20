import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { MindtaskerItem } from "../types.ts";
import {
  addDaysYmd,
  calendarChipFocusYmd,
  calendarDayDotClass,
  calendarDayTaskRowClass,
  calendarDayTaskRowStyle,
  calendarMonthExpandRange,
  calendarMonthFromYmd,
  calendarSwipeMonthDelta,
  calendarItemDueIso,
  calendarTasks,
  calendarOccurrenceYmds,
  firstBusyCalendarYmd,
  firstCalendarMatchYmd,
  groupCalendarSearchHitsByDay,
  groupCalendarTasksByDay,
  uniqueCalendarSearchHits,
  calendarSearchHitsFromItems,
  hebrewMonthTitle,
  isCalendarRecurringItem,
  monthGrid,
  shiftMonth,
  taskCalendarDayKey,
} from "./task-calendar.ts";

function item(overrides: Partial<MindtaskerItem> = {}): MindtaskerItem {
  return {
    id: overrides.id ?? "1",
    user_id: "user",
    source_material_id: null,
    title: overrides.title ?? "משימה",
    content: "",
    is_actionable: true,
    status: "pending",
    due_date: "2026-10-15T07:00:00.000Z",
    completed_at: null,
    tags: [],
    metadata: null,
    sort_order: 10,
    last_interacted_at: "2026-10-15T08:00:00.000Z",
    created_at: "2026-10-15T08:00:00.000Z",
    updated_at: "2026-10-15T08:00:00.000Z",
    ...overrides,
  };
}

describe("BabiTk task calendar", () => {
  it("builds a Sunday-first October 2026 grid", () => {
    const cells = monthGrid(2026, 10);
    assert.equal(cells.length, 42);
    assert.equal(cells[0]?.ymd, "2026-09-27");
    assert.equal(cells[4]?.ymd, "2026-10-01");
    assert.equal(cells[4]?.inMonth, true);
    assert.equal(cells[0]?.inMonth, false);
    assert.equal(hebrewMonthTitle(2026, 10), "אוקטובר 2026");
  });

  it("uses בשעה from the item text instead of the default 09:00 due", () => {
    const iso = calendarItemDueIso(
      item({
        title: "הגשת עבודה בסימולציה עסקית בלימודים",
        content: "הגשת עבודה בסימולציה עסקית בלימודים בתאריך 24/10/2026 בשעה 22:00",
        due_date: "2026-10-24T06:00:00.000Z",
      }),
    );
    assert.ok(iso);
    assert.equal(taskCalendarDayKey(iso), "2026-10-24");
    assert.equal(new Date(iso).toISOString(), "2026-10-24T19:00:00.000Z");
  });

  it("groups dated tasks by Jerusalem day, including inbox and analysis dates", () => {
    const tasks = calendarTasks([
      item({ id: "keep", title: "פגישה", due_date: "2026-10-15T07:00:00.000Z" }),
      item({
        id: "inbox",
        title: "מהמחברת",
        status: "inbox",
        due_date: "2026-10-16T07:00:00.000Z",
      }),
      item({
        id: "analysis",
        title: "מניתוח",
        due_date: null,
        metadata: { analysis: { target_at: "2026-10-17T09:00:00.000Z" } },
      }),
      item({ id: "done", status: "completed", completed_at: "2026-10-15T08:00:00.000Z" }),
      item({ id: "none", due_date: null }),
    ]);
    assert.deepEqual(
      tasks.map((entry) => entry.id),
      ["keep", "inbox", "analysis"],
    );
    const grouped = groupCalendarTasksByDay(tasks);
    assert.equal(grouped.get("2026-10-15")?.[0]?.item.title, "פגישה");
    assert.equal(grouped.get("2026-10-16")?.[0]?.item.id, "inbox");
    assert.equal(grouped.get("2026-10-17")?.[0]?.item.id, "analysis");
  });

  it("expands a daily recurring task onto every day in the visible month", () => {
    const range = { fromYmd: "2026-10-01", toYmd: "2026-10-31" };
    const grouped = groupCalendarTasksByDay(
      [
        item({
          id: "daily",
          title: "תרופה",
          due_date: "2026-10-15T07:00:00.000Z",
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
      range,
    );
    assert.equal(grouped.get("2026-10-01")?.[0]?.item.id, "daily");
    assert.equal(grouped.get("2026-10-31")?.[0]?.item.id, "daily");
    assert.equal(grouped.get("2026-09-30"), undefined);
    assert.equal(grouped.get("2026-11-01"), undefined);
    assert.equal(grouped.get("2026-10-16")?.length, 1);
  });

  it("expands weekly and Israeli weekday recurrence across the month", () => {
    const range = { fromYmd: "2026-10-01", toYmd: "2026-10-31" };
    const weekly = groupCalendarTasksByDay(
      [
        item({
          id: "weekly",
          due_date: "2026-10-15T07:00:00.000Z",
          metadata: { reminder_recurrence: "weekly" },
        }),
      ],
      range,
    );
    // 2026-10-15 is Thursday; series is every Thursday.
    assert.equal(weekly.get("2026-10-08")?.[0]?.item.id, "weekly");
    assert.equal(weekly.get("2026-10-15")?.[0]?.item.id, "weekly");
    assert.equal(weekly.get("2026-10-22")?.[0]?.item.id, "weekly");
    assert.equal(weekly.get("2026-10-16"), undefined);

    const weekdays = groupCalendarTasksByDay(
      [
        item({
          id: "weekdays",
          due_date: "2026-10-15T07:00:00.000Z",
          metadata: { reminder_recurrence: "weekdays" },
        }),
      ],
      range,
    );
    assert.equal(weekdays.get("2026-10-15")?.[0]?.item.id, "weekdays");
    assert.equal(weekdays.get("2026-10-16"), undefined);
    assert.equal(weekdays.get("2026-10-17"), undefined);
    assert.equal(weekdays.get("2026-10-18")?.[0]?.item.id, "weekdays");
    assert.equal(weekdays.get("2026-10-19")?.[0]?.item.id, "weekdays");
  });

  it("expands a monthly task onto the matching day of nearby months", () => {
    const october = groupCalendarTasksByDay(
      [
        item({
          id: "monthly",
          due_date: "2026-10-15T07:00:00.000Z",
          metadata: { reminder_recurrence: "monthly" },
        }),
      ],
      calendarMonthExpandRange(2026, 10),
    );
    assert.equal(october.get("2026-10-15")?.[0]?.item.id, "monthly");
    assert.equal(october.get("2026-10-16"), undefined);
    const november = groupCalendarTasksByDay(
      [
        item({
          id: "monthly",
          due_date: "2026-10-15T07:00:00.000Z",
          metadata: { reminder_recurrence: "monthly" },
        }),
      ],
      calendarMonthExpandRange(2026, 11),
    );
    assert.equal(november.get("2026-11-15")?.[0]?.item.id, "monthly");
  });

  it("keys due dates in Asia/Jerusalem", () => {
    assert.equal(taskCalendarDayKey("2026-10-14T22:00:00.000Z"), "2026-10-15");
    assert.equal(addDaysYmd("2026-10-31", 1), "2026-11-01");
    assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  });

  it("maps today/tomorrow chips to the Jerusalem day to open", () => {
    const morning = new Date("2026-10-15T07:00:00.000Z");
    assert.equal(calendarChipFocusYmd("today", morning), "2026-10-15");
    assert.equal(calendarChipFocusYmd("tomorrow", morning), "2026-10-16");
    assert.equal(calendarChipFocusYmd("overdue", morning), null);
    assert.equal(calendarChipFocusYmd("all", morning), null);
    assert.deepEqual(calendarMonthFromYmd("2026-11-01"), { year: 2026, month: 11 });
    const monthEnd = new Date("2026-10-31T10:00:00.000Z");
    assert.equal(calendarChipFocusYmd("tomorrow", monthEnd), "2026-11-01");
  });

  it("pads month expand range with the previous and next months", () => {
    assert.deepEqual(calendarMonthExpandRange(2026, 10), {
      fromYmd: "2026-09-01",
      toYmd: "2026-11-30",
    });
  });

  it("maps a horizontal swipe to previous or next month", () => {
    assert.equal(calendarSwipeMonthDelta(80), 1);
    assert.equal(calendarSwipeMonthDelta(-80), -1);
    assert.equal(calendarSwipeMonthDelta(10), 0);
    assert.equal(calendarSwipeMonthDelta(Number.NaN), 0);
  });

  it("jumps daily recurrence across a range without walking back from the seed", () => {
    assert.deepEqual(
      calendarOccurrenceYmds("2026-01-01", "daily", "2026-10-15", "2026-10-17"),
      ["2026-10-15", "2026-10-16", "2026-10-17"],
    );
    assert.deepEqual(
      calendarOccurrenceYmds("2026-10-01", "weekly", "2026-10-15", "2026-10-29"),
      ["2026-10-15", "2026-10-22", "2026-10-29"],
    );
  });

  it("picks the first busy calendar day on or after today for search jumps", () => {
    const around = "2026-10-15";
    assert.equal(
      firstBusyCalendarYmd(
        [
          item({
            id: "later",
            title: "פגישה",
            due_date: "2026-10-20T07:00:00.000Z",
          }),
          item({
            id: "past",
            title: "עבר",
            due_date: "2026-10-01T07:00:00.000Z",
          }),
        ],
        around,
      ),
      "2026-10-20",
    );
    assert.equal(
      firstBusyCalendarYmd(
        [item({ id: "none", title: "בלי תאריך", due_date: null })],
        around,
      ),
      null,
    );
    assert.equal(
      firstBusyCalendarYmd(
        [
          item({
            id: "daily",
            title: "תרופה",
            due_date: "2026-01-02T07:00:00.000Z",
            metadata: { reminder_recurrence: "daily" },
          }),
        ],
        around,
      ),
      around,
    );
  });

  it("lists unique search hits across dates and paints matching days red", () => {
    const grouped = groupCalendarTasksByDay(
      [
        item({
          id: "a",
          title: "רופא",
          due_date: "2026-10-16T07:00:00.000Z",
        }),
        item({
          id: "b",
          title: "תרופה",
          due_date: "2026-10-20T07:00:00.000Z",
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
      { fromYmd: "2026-10-15", toYmd: "2026-10-22" },
    );
    const hits = uniqueCalendarSearchHits(grouped, "2026-10-15");
    assert.deepEqual(
      hits.map((hit) => hit.item.id),
      ["b", "a"],
    );
    assert.equal(hits[0]?.ymd, "2026-10-15");
    assert.equal(hits[1]?.ymd, "2026-10-16");
    assert.ok((hits[0]?.extraDayCount ?? 0) > 0);
    const groups = groupCalendarSearchHitsByDay(hits);
    assert.equal(groups[0]?.ymd, "2026-10-15");
    assert.equal(groups[1]?.ymd, "2026-10-16");
    assert.match(calendarDayDotClass(false, { searchHit: true }), /bg-red-500/);
    assert.match(calendarDayDotClass(false, { searchHit: true }), /babitk-calendar-dot--search/);
  });

  it("opens tag/search match mode on the first listed result, even when it is in the past", () => {
    const ymd = firstCalendarMatchYmd(
      [
        item({
          id: "old",
          title: "סגירת פרויקט",
          tags: ["עבודה"],
          due_date: "2026-07-21T09:00:00+03:00",
        }),
        item({
          id: "daily",
          title: "תזכורת יומית",
          tags: ["עבודה"],
          due_date: "2026-07-20T09:00:00+03:00",
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
      "2026-10-20",
    );
    assert.equal(ymd, "2026-07-21");
  });

  it("lists every match under the calendar with a date, including created_at fallback", () => {
    const hits = calendarSearchHitsFromItems(
      [
        item({
          id: "created",
          title: "לקנות חלב",
          due_date: null,
          created_at: "2026-09-02T08:00:00.000Z",
        }),
        item({
          id: "far",
          title: "רופא",
          due_date: "2027-03-01T07:00:00.000Z",
        }),
        item({
          id: "near",
          title: "פגישה",
          due_date: "2026-10-16T07:00:00.000Z",
        }),
      ],
      "2026-10-15",
    );
    assert.deepEqual(
      hits.map((hit) => hit.item.id),
      ["created", "near", "far"],
    );
    assert.equal(hits[0]?.ymd, "2026-09-02");
    assert.ok(hits[0]?.dueIso);
    assert.equal(hits[1]?.ymd, "2026-10-16");
    assert.equal(hits[2]?.ymd, "2027-03-01");
    const groups = groupCalendarSearchHitsByDay(hits);
    assert.deepEqual(
      groups.map((group) => group.ymd),
      ["2026-09-02", "2026-10-16", "2027-03-01"],
    );
  });

  it("uses a light mint tone for recurring calendar items", () => {
    assert.equal(isCalendarRecurringItem(item()), false);
    assert.equal(
      isCalendarRecurringItem(item({ metadata: { reminder_recurrence: "daily" } })),
      true,
    );
    assert.equal(
      isCalendarRecurringItem(item({ metadata: { reminder_recurrence: "weekly" } })),
      true,
    );
    assert.equal(
      isCalendarRecurringItem(
        item({ metadata: '{"reminder_recurrence":"monthly"}' as unknown as MindtaskerItem["metadata"] }),
      ),
      true,
    );
    const once = calendarDayTaskRowClass(false);
    const repeating = calendarDayTaskRowClass(true);
    assert.match(once, /bg-white/);
    assert.doesNotMatch(once, /babitk-calendar-day-task--recurring/);
    assert.match(repeating, /babitk-calendar-day-task--recurring/);
    assert.match(repeating, /bg-teal-100/);
    assert.equal(calendarDayTaskRowStyle(false), undefined);
    assert.equal(calendarDayTaskRowStyle(true)?.backgroundColor, "#c5f6e4");
    assert.match(calendarDayDotClass(true), /bg-teal-400/);
    assert.match(calendarDayDotClass(false), /bg-blue-500/);
    assert.doesNotMatch(calendarDayDotClass(true), /bg-red-500/);
  });
});

function jerusalemClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

describe("calendar 09:00 stays 09:00 (never 01:00)", () => {
  it("does not read a bare number in the text as a clock", () => {
    for (const title of [
      "לקנות 1 לחם",
      "רופא חדר 1",
      "שיעור 1",
      "לקנות 1.5 קילו קמח",
      "פגישה עם 3 אנשים",
    ]) {
      const iso = calendarItemDueIso(
        item({ title, due_date: "2026-12-21T07:00:00.000Z" }),
      );
      assert.ok(iso, title);
      assert.equal(jerusalemClock(iso), "09:00", title);
    }
  });

  it("still uses an explicit clock written in the text", () => {
    const iso = calendarItemDueIso(
      item({
        title: "להתקשר לדני",
        content: "מחר בשעה 1",
        due_date: "2026-12-21T07:00:00.000Z",
      }),
    );
    assert.ok(iso);
    assert.equal(jerusalemClock(iso), "01:00");
  });

  it("keeps a manually set 09:00 even if the text has a clock", () => {
    const iso = calendarItemDueIso(
      item({
        title: "תור",
        content: "בשעה 14:00",
        due_date: "2026-12-21T07:00:00.000Z",
        metadata: { reminder_manual: true },
      }),
    );
    assert.ok(iso);
    assert.equal(jerusalemClock(iso), "09:00");
  });

  it("shows one-off 09:00 items at 09:00 in winter and summer", () => {
    const grouped = groupCalendarTasksByDay(
      [
        item({ id: "w", title: "חורף", due_date: "2026-12-21T09:00:00+02:00" }),
        item({ id: "s", title: "קיץ", due_date: "2026-07-01T09:00:00+03:00" }),
      ],
      { fromYmd: "2026-06-01", toYmd: "2026-12-31" },
    );
    assert.equal(jerusalemClock(grouped.get("2026-12-21")![0]!.dueIso), "09:00");
    assert.equal(jerusalemClock(grouped.get("2026-07-01")![0]!.dueIso), "09:00");
  });

  it("keeps recurring 09:00 occurrences at 09:00 across DST changes", () => {
    // Israel DST ends 2026-10-25 and starts 2026-03-27.
    const grouped = groupCalendarTasksByDay(
      [
        item({
          id: "daily",
          title: "יומי",
          due_date: "2026-07-01T06:00:00.000Z",
          metadata: { reminder_recurrence: "daily" },
        }),
        item({
          id: "weekdays",
          title: "ימי חול",
          due_date: "2026-10-20T09:00:00+03:00",
          metadata: { reminder_recurrence: "weekdays" },
        }),
        item({
          id: "weekly",
          title: "שבועי",
          due_date: "2026-03-20T09:00:00+02:00",
          metadata: { reminder_recurrence: "weekly" },
        }),
        item({
          id: "bare",
          title: "לקנות 1 לחם",
          due_date: "2026-12-01T07:00:00.000Z",
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
      { fromYmd: "2026-03-01", toYmd: "2026-12-31" },
    );
    let checked = 0;
    for (const [ymd, list] of grouped) {
      for (const entry of list) {
        assert.equal(
          jerusalemClock(entry.dueIso),
          "09:00",
          `${entry.item.id} on ${ymd}`,
        );
        assert.equal(taskCalendarDayKey(entry.dueIso), ymd);
        checked += 1;
      }
    }
    assert.ok(checked > 300);
    // Occurrences on both sides of each transition.
    for (const ymd of ["2026-10-24", "2026-10-25", "2026-03-26", "2026-03-27"]) {
      assert.ok(grouped.get(ymd)?.some((e) => e.item.id === "daily"), ymd);
    }
  });

  it("keeps recurring search hits at 09:00 across DST", () => {
    const hits = calendarSearchHitsFromItems(
      [
        item({
          id: "daily",
          title: "יומי",
          due_date: "2026-07-01T06:00:00.000Z",
          metadata: { reminder_recurrence: "daily" },
        }),
      ],
      "2026-12-20",
    );
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.ymd, "2026-12-20");
    assert.equal(jerusalemClock(hits[0]!.dueIso), "09:00");
  });
});

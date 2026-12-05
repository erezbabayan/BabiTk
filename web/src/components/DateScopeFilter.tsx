import type { BoardDateFilter } from "../lib/filter-items";

interface DateScopeFilterProps {
  value: BoardDateFilter;
  onChange: (value: BoardDateFilter) => void;
}

const CHIPS: Array<{
  id: Exclude<BoardDateFilter, "all">;
  label: string;
  title: string;
}> = [
  {
    id: "today",
    label: "היום",
    title: "הצג פריטים עם תאריך להיום",
  },
  {
    id: "tomorrow",
    label: "מחר",
    title: "הצג פריטים עם תאריך למחר",
  },
  {
    id: "overdue",
    label: "עבר",
    title: "הצג פריטים שהתאריך שלהם עבר",
  },
  {
    id: "undated",
    label: "ללא תאריך",
    title: "הצג פריטים בלי תאריך מוגדר",
  },
];

/** Date-scope chips shown on every board: today, tomorrow, overdue, and no date. */
export function DateScopeFilter({ value, onChange }: DateScopeFilterProps) {
  return (
    <>
      {CHIPS.map((chip) => {
        const active = value === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            data-no-drag-scroll
            onClick={() => onChange(active ? "all" : chip.id)}
            className={`board-chip${active ? " board-chip--on" : ""}`}
            aria-pressed={active}
            title={chip.title}
          >
            {chip.label}
          </button>
        );
      })}
    </>
  );
}

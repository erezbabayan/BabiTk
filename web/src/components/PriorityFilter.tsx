import { PriorityStar } from "./PriorityStar";

interface PriorityFilterProps {
  active: boolean;
  onToggle: (active: boolean) => void;
}

/** Toggle board list to priority-starred items only. */
export function PriorityFilter({ active, onToggle }: PriorityFilterProps) {
  return (
    <button
      type="button"
      data-no-drag-scroll
      onClick={() => onToggle(!active)}
      className={`board-chip board-chip--priority${active ? " board-chip--on" : ""}`}
      aria-pressed={active}
    >
      <PriorityStar active={active} size={12} />
      עדיפויות
    </button>
  );
}

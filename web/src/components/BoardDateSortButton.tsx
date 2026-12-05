import { boardToolbarButtonClass, type BoardToolbarTone } from "../lib/board-toolbar";
import { nextDateSortDirection, type BoardDateSortDirection } from "../lib/board-date-sort";
import { NotebookIcon } from "./NotebookIcons";

interface BoardDateSortButtonProps {
  direction: BoardDateSortDirection;
  onDirectionChange: (direction: BoardDateSortDirection) => void;
  tone?: BoardToolbarTone;
}

function sortTitle(direction: BoardDateSortDirection): string {
  if (direction === "asc") return "מיון לפי תאריך: ישן → חדש";
  if (direction === "desc") return "מיון לפי תאריך: חדש → ישן";
  return "מיון לפי תאריך";
}

export function BoardDateSortButton({
  direction,
  onDirectionChange,
  tone = "slate",
}: BoardDateSortButtonProps) {
  const iconTone = tone === "blue" ? "blue" : tone === "orange" ? "orange" : "slate";
  return (
    <button
      type="button"
      onClick={() => onDirectionChange(nextDateSortDirection(direction))}
      title={sortTitle(direction)}
      aria-pressed={direction !== null}
      aria-label={sortTitle(direction)}
      className={boardToolbarButtonClass(tone, direction !== null)}
    >
      <NotebookIcon name="sort" size={13} tone={iconTone} />
      <span>תאריך</span>
    </button>
  );
}

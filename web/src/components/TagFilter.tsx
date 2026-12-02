import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NotebookIcon } from "./NotebookIcons";
import { TagChip } from "./TagChip";
import { colorForTag, type UserTag } from "../lib/tags";
import { tagFilterAriaLabel, tagFilterTriggerLabel } from "../lib/tag-filter";
import { boardToolbarButtonClass, type BoardToolbarTone } from "../lib/board-toolbar";

interface TagFilterProps {
  tags: string[];
  selected: string | null;
  onSelect: (tag: string | null) => void;
  userTags?: UserTag[];
  tone?: BoardToolbarTone;
  /** «עוד» on narrow screens, «סינון» from sm and up. */
  compactIdleLabel?: boolean;
}

interface PanelPosition {
  top: number;
  left: number;
  width: number;
}

function TagFilterPanel({
  tags,
  selected,
  onSelect,
  userTags,
  panelRef,
  style,
}: {
  tags: string[];
  selected: string | null;
  onSelect: (tag: string | null) => void;
  userTags: UserTag[];
  panelRef: React.RefObject<HTMLDivElement | null>;
  style: PanelPosition;
}) {
  return (
    <div
      ref={panelRef}
      data-no-drag-scroll
      className="fixed z-[120] flex max-h-[min(40vh,240px)] flex-wrap gap-1.5 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg"
      style={{ top: style.top, left: style.left, width: style.width }}
      onWheel={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={`rounded-full px-2 py-0.5 text-xs ${
          selected === null
            ? "bg-slate-700 text-white"
            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
        }`}
      >
        הכל
      </button>
      {tags.map((tag) => (
        <TagChip
          key={tag}
          name={tag}
          color={colorForTag(tag, userTags)}
          size="sm"
          selected={selected === tag}
          onClick={() => onSelect(selected === tag ? null : tag)}
        />
      ))}
    </div>
  );
}

export function TagFilter({
  tags,
  selected,
  onSelect,
  userTags = [],
  tone = "slate",
  compactIdleLabel = true,
}: TagFilterProps) {
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<PanelPosition | null>(null);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) {
      setPanelStyle(null);
      return;
    }

    function updatePosition() {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, 240), Math.max(160, window.innerWidth - 16));
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      setPanelStyle({
        top: rect.bottom + 4,
        left,
        width,
      });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (anchorRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  if (tags.length === 0) {
    return null;
  }

  const idleLabel = compactIdleLabel ? (
    <>
      <span className="sm:hidden">עוד</span>
      <span className="hidden sm:inline">סינון</span>
    </>
  ) : (
    tagFilterTriggerLabel(null)
  );

  return (
    <div
      className="relative z-[1] shrink-0"
      data-no-drag-scroll
      onWheel={(e) => e.stopPropagation()}
    >
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={boardToolbarButtonClass(tone, Boolean(selected) || open)}
        aria-expanded={open}
        aria-label={tagFilterAriaLabel(selected)}
        title={tagFilterAriaLabel(selected)}
      >
        <NotebookIcon name="filter" size={13} tone={tone === "blue" ? "blue" : tone === "orange" ? "orange" : "slate"} />
        <span className="max-w-[7rem] min-w-0 truncate whitespace-nowrap">
          {selected ? tagFilterTriggerLabel(selected) : idleLabel}
        </span>
      </button>

      {open && panelStyle
        ? createPortal(
            <TagFilterPanel
              tags={tags}
              selected={selected}
              onSelect={(tag) => {
                onSelect(tag);
                setOpen(false);
              }}
              userTags={userTags}
              panelRef={panelRef}
              style={panelStyle}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

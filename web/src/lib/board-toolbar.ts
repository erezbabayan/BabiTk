export type BoardToolbarTone = "slate" | "blue" | "orange";

/** Shared pill style for board toolbar controls. */
export const BOARD_TOOLBAR_BUTTON_CLASS = "board-pill";

export const BOARD_TOOLBAR_ICON_BUTTON_CLASS = "board-pill !h-10 !w-10 !min-w-10 !px-0";

export function boardToolbarButtonClass(tone: BoardToolbarTone, active = false): string {
  return `board-pill board-pill--${tone}${active ? " board-pill--on" : ""}`;
}

export function boardToolbarIconButtonClass(tone: BoardToolbarTone, active = false): string {
  return `${BOARD_TOOLBAR_ICON_BUTTON_CLASS} board-pill--${tone}${active ? " board-pill--on" : ""}`;
}

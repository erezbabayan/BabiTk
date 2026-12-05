import type { TextStyle, ViewStyle } from "react-native";

export type BoardToolbarTone = "slate" | "blue" | "orange";

export const boardToolbarBtn: ViewStyle = {
  borderWidth: 1,
  borderColor: "rgba(203, 213, 225, 0.95)",
  borderRadius: 999,
  paddingHorizontal: 11,
  paddingVertical: 0,
  backgroundColor: "rgba(255,255,255,0.86)",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 40,
  height: 40,
  flexShrink: 0,
  flexDirection: "row",
  gap: 5,
};

const TOOLBAR_TEXT: Record<BoardToolbarTone, TextStyle> = {
  slate: { color: "#334155" },
  blue: { color: "#1d4ed8" },
  orange: { color: "#c2410c" },
};

const TOOLBAR_ACTIVE_BG: Record<BoardToolbarTone, ViewStyle> = {
  slate: { backgroundColor: "#e2e8f0", borderColor: "#94a3b8" },
  blue: { backgroundColor: "#dbeafe", borderColor: "#93c5fd" },
  orange: { backgroundColor: "#ffedd5", borderColor: "#fdba74" },
};

export function boardToolbarText(tone: BoardToolbarTone): TextStyle {
  return { fontWeight: "600", fontSize: 12, lineHeight: 16, ...TOOLBAR_TEXT[tone] };
}

export function boardToolbarBtnActive(tone: BoardToolbarTone): ViewStyle {
  return TOOLBAR_ACTIVE_BG[tone];
}

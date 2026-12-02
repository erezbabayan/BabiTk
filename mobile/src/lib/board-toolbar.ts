import type { TextStyle, ViewStyle } from "react-native";

export type BoardToolbarTone = "slate" | "blue" | "orange";

export const boardToolbarBtn: ViewStyle = {
  borderWidth: 1,
  borderColor: "rgba(203, 213, 225, 0.9)",
  borderRadius: 8,
  paddingHorizontal: 12,
  paddingVertical: 8,
  backgroundColor: "rgba(255,255,255,0.95)",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 44,
  flexShrink: 0,
};

const TOOLBAR_TEXT: Record<BoardToolbarTone, TextStyle> = {
  slate: { color: "#334155" },
  blue: { color: "#1d4ed8" },
  orange: { color: "#c2410c" },
};

export function boardToolbarText(tone: BoardToolbarTone): TextStyle {
  return { fontWeight: "600", fontSize: 13, lineHeight: 16, ...TOOLBAR_TEXT[tone] };
}

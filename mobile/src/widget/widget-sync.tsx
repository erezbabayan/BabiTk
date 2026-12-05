import { Platform } from "react-native";
import { getWidgetInfo, requestWidgetUpdateById } from "react-native-android-widget";
import { BabiTkWidget } from "./BabiTkWidget";
import {
  buildWidgetSnapshot,
  signedOutSnapshot,
  snapshotsEqualIgnoringTime,
  widgetSizeForHeight,
  WIDGET_NAME,
  type WidgetBoard,
  type WidgetSourceItem,
} from "./widget-model";
import { redrawAllWidgets } from "./widget-draw";
import { readWidgetBoard, readWidgetSnapshot, writeWidgetSnapshot } from "./widget-storage";

/** Redraw every placed widget and wait until the draws really happened (see widget-draw.ts). */
async function redrawWidgets(): Promise<void> {
  const snapshot = await readWidgetSnapshot();
  await redrawAllWidgets({
    listWidgets: () => getWidgetInfo(WIDGET_NAME),
    drawOne: (info) =>
      requestWidgetUpdateById({
        widgetName: WIDGET_NAME,
        widgetId: info.widgetId,
        renderWidget: async (current) => {
          const board = await readWidgetBoard(current.widgetId);
          return <BabiTkWidget snapshot={snapshot} board={board} size={widgetSizeForHeight(current.height)} />;
        },
        widgetNotFound: () => undefined,
      }),
  });
}

/** Called by the app after its boards load or change. Never throws. */
export async function syncWidgetBoards(
  boards: Record<WidgetBoard, readonly WidgetSourceItem[]>,
): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const next = buildWidgetSnapshot(boards);
    const previous = await readWidgetSnapshot();
    // Skip identical content unless the old one is getting old (keeps "updated" fresh).
    if (snapshotsEqualIgnoringTime(previous, next) && previous && next.updatedAt - previous.updatedAt < 10 * 60_000) {
      return;
    }
    await writeWidgetSnapshot(next);
    await redrawWidgets();
  } catch {
    // The widget is best-effort; never disturb the app.
  }
}

/** Called on sign-out so the widget stops showing the previous user's items. */
export async function clearWidgetBoards(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await writeWidgetSnapshot(signedOutSnapshot());
    await redrawWidgets();
  } catch {
    // ignore
  }
}

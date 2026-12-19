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

export interface SyncWidgetOptions {
  /**
   * Redraw even when the snapshot content is unchanged. Used when the app opens or
   * returns to the foreground: a widget placed while the app was closed may still
   * show only its initial layout (e.g. WorkManager delayed by battery saver).
   */
  forceRepaint?: boolean;
}

const FOREGROUND_REPAINT_MIN_GAP_MS = 5_000;
let lastForcedRepaintAt = 0;

/** Pure decision (unit-tested): should this sync skip writing + redrawing? */
export function shouldSkipWidgetSync(
  previous: { updatedAt: number } | null,
  next: { updatedAt: number },
  sameContent: boolean,
  forceRepaint: boolean,
): boolean {
  if (forceRepaint) return false;
  return Boolean(sameContent && previous && next.updatedAt - previous.updatedAt < 10 * 60_000);
}

/** Called by the app after its boards load or change. Never throws. */
export async function syncWidgetBoards(
  boards: Record<WidgetBoard, readonly WidgetSourceItem[]>,
  options: SyncWidgetOptions = {},
): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const forceRepaint = options.forceRepaint === true;
    if (forceRepaint && Date.now() - lastForcedRepaintAt < FOREGROUND_REPAINT_MIN_GAP_MS) return;
    const next = buildWidgetSnapshot(boards);
    const previous = await readWidgetSnapshot();
    // Skip identical content unless the old one is getting old (keeps "updated" fresh).
    if (shouldSkipWidgetSync(previous, next, snapshotsEqualIgnoringTime(previous, next), forceRepaint)) {
      return;
    }
    if (forceRepaint) lastForcedRepaintAt = Date.now();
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

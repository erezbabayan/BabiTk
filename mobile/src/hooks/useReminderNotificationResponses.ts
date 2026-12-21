import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Notifications from "expo-notifications";

import {
  flushPendingReminderDones,
  flushPendingReminderSnoozes,
  handleReminderActionResponse,
} from "../lib/reminder-notification-handler";
import { parseReminderAction, reminderItemIdFromContent } from "../lib/reminder-notification-actions";

/**
 * Reminder notification taps while the app runs, plus the cold-start tap.
 * Buttons are applied in place; a body tap calls onOpenItem(itemId) so the
 * board can open that item (warm start via the listener, cold start via the
 * last stored response). Also retries any «בוצע» the server has not confirmed
 * yet (app start and every return to the foreground).
 */
export function useReminderNotificationResponses(
  enabled: boolean,
  onOpenItem: (itemId: string) => void,
): void {
  const openRef = useRef(onOpenItem);
  openRef.current = onOpenItem;
  const openedKeys = useRef(new Set<string>());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const handle = (response: Notifications.NotificationResponse | null | undefined) => {
      if (!response || cancelled) return;
      const action = parseReminderAction(response.actionIdentifier);
      if (action === "open") {
        const itemId = reminderItemIdFromContent(response.notification.request.content);
        if (!itemId) return;
        const key = `${response.notification.request.identifier}|open`;
        if (openedKeys.current.has(key)) return;
        openedKeys.current.add(key);
        openRef.current(itemId);
        void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        return;
      }
      if (action) {
        // Drop the stored response so a remount does not replay it.
        void handleReminderActionResponse(response).finally(() => {
          void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        });
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then(handle)
      .catch(() => undefined);
    const sub = Notifications.addNotificationResponseReceivedListener(handle);
    void flushPendingReminderDones().catch(() => undefined);
    void flushPendingReminderSnoozes().catch(() => undefined);
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void flushPendingReminderDones().catch(() => undefined);
        void flushPendingReminderSnoozes().catch(() => undefined);
      }
    });
    return () => {
      cancelled = true;
      sub.remove();
      appStateSub.remove();
    };
  }, [enabled]);
}

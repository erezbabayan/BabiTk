/**
 * Pure helpers for the in-app reminder dialog's
 * addNotificationReceivedListener. No React Native imports, so tests can load it.
 *
 * While the app is open, Expo delivers every incoming notification to that
 * listener — including silent data-only pushes (widget_refresh, raw headless
 * item_reminder) that have no title or body. Those must not open the empty
 * «תזכורת» dialog; the background task already handles them (widget redraw, or
 * a local notification with title/body/itemId that this helper will accept).
 */
export type ReceivedNotificationContent = {
  title?: unknown;
  body?: unknown;
  data?: unknown;
  dataString?: unknown;
};

export type ReceivedReminderAlert = {
  _id: string;
  title: string;
  body: string;
  itemId?: string;
  skipOsEcho: boolean;
};

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* not JSON */
  }
  return null;
}

/**
 * Read the push data object from a notification's content.
 * The JS listener usually gets `content.data` already parsed; a raw Android
 * bundle (and some foreground data-only deliveries) keeps it only as JSON in
 * `content.dataString` or `content.data.dataString`.
 */
export function parseReceivedNotificationData(
  content: ReceivedNotificationContent | null | undefined,
): Record<string, unknown> | null {
  if (!content || typeof content !== "object") return null;

  const fromString =
    typeof content.dataString === "string" ? parseJsonObject(content.dataString) : null;
  if (fromString) return fromString;

  const raw = content.data;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.dataString === "string") {
    const nested = parseJsonObject(record.dataString);
    if (nested) return nested;
  }
  return record;
}

export function receivedNotificationItemId(
  data: Record<string, unknown> | null,
): string | undefined {
  if (!data) return undefined;
  return asNonEmptyString(data.itemId) ?? asNonEmptyString(data.taskId);
}

/**
 * Build the in-app reminder dialog from a received notification, or null to
 * ignore it (silent widget refresh, raw headless reminder, echo, empty).
 */
export function reminderAlertFromReceivedNotification(
  content: ReceivedNotificationContent | null | undefined,
  requestIdentifier: string,
): ReceivedReminderAlert | null {
  if (!content) return null;
  const data = parseReceivedNotificationData(content);
  if (data?.source === "in_app_echo") return null;
  if (data?.source === "reminder_done_fallback") return null; // REMINDER_DONE_FALLBACK_SOURCE
  if (data?.source === "server_push" && data.kind === "widget_refresh") return null;

  const title = asNonEmptyString(content.title);
  const body = typeof content.body === "string" ? content.body : "";
  const hasBody = Boolean(asNonEmptyString(content.body));
  const itemId = receivedNotificationItemId(data);

  // Raw headless item_reminder has the item id in data but no title/body.
  // The background task presents a local notification with both; show that one.
  if (data?.source === "server_push" && data.kind === "item_reminder" && !title && !hasBody) {
    return null;
  }
  if (!title && !hasBody && !itemId) return null;

  const notificationId =
    asNonEmptyString(data?.notificationId) ?? `local-${requestIdentifier}`;

  return {
    _id: notificationId,
    title: title ?? "תזכורת",
    body,
    ...(itemId ? { itemId } : {}),
    skipOsEcho: data?.source === "server_push",
  };
}

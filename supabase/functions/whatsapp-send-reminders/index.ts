import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { matchesAnySecret } from "../_shared/safe-compare.ts";
import {
  deriveReminderActionKey,
  REMINDER_ACTION_TOKEN_TTL_SECONDS,
  signReminderActionToken,
} from "../_shared/reminder-action-token.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

import {
  appendDigestSlot,
  buildWhatsAppDigestMessage,
  digestSlotKey,
  isDigestDayAllowed,
  isSameLocalDay,
  localDateKey,
  localHour,
  localWeekday,
  resolveDigestDays,
  resolveDigestHours,
  type DigestItem,
} from "../_shared/whatsapp-digest.ts";
import {
  buildWhatsAppReminderMessage,
  patchAfterReminderSent,
  resolveItemNotifyAt,
  resolveReminderDestination,
  sendGreenApiChatMessage,
  stampWhatsAppReminderFireAt,
  whatsappReminderFireStamp,
} from "../_shared/whatsapp-reminders.ts";
import {
  digestDueWindowIso,
  isReminderOverdueBeyondWindow,
  reminderDueQueryCutoffIso,
  reminderDueQueryFloorIso,
} from "../_shared/task-reminder-due.ts";
import { dispatchProactiveWhatsApp } from "../_shared/whatsapp-proactive-dispatch.ts";
import { dispatchNotebookReminders } from "../_shared/notebook-reminder-dispatch.ts";
import { isInsideShabbatQuiet } from "../_shared/jewish-calendar.ts";
import { envFlagEnabled } from "../_shared/proactive-whatsapp.ts";
import {
  REMINDERS_CRON_LEASE,
  REMINDERS_CRON_LEASE_TTL_SECONDS,
  withCronLease,
} from "../_shared/cron-lease.ts";
import {
  buildItemReminderPushMessages,
  headlessPushTokens,
  pushAllowedByPreference,
  pushReminderFireStamp,
  sendExpoPushMessages,
  shouldSendItemPush,
  uniqueExpoPushTokens,
  withPushReminderStamp,
} from "../_shared/expo-push.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CRON_SECRET = Deno.env.get("REMINDER_CRON_SECRET")?.trim() ?? "";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
    },
  });
}

function bearerToken(req: Request): string {
  const auth = req.headers.get("Authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
}

function isCronAuth(req: Request): boolean {
  // Header only; constant-time. (No caller used ?token=, verified in edge logs.)
  return matchesAnySecret(bearerToken(req), [SERVICE_ROLE, CRON_SECRET]);
}

async function userIdFromJwt(
  req: Request,
  admin: ReturnType<typeof createClient>,
): Promise<string | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

type ReminderUserRow = {
  phone: string | null;
  phone_verified: boolean;
  notify_whatsapp_group: boolean | null;
  whatsapp_capture_group_chat_id: string | null;
};

type GatewayRow = {
  instance_id: string;
  api_token: string;
  api_url: string;
};

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!SUPABASE_URL || !SERVICE_ROLE) {
    return json({ error: "missing_supabase_env" }, 500);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const cron = isCronAuth(req);
  const scopedUserId = cron ? null : await userIdFromJwt(req, admin);
  if (!cron && !scopedUserId) {
    return json({ error: "not_authenticated" }, 401);
  }

  let body: { test?: boolean; itemId?: string; fireAt?: string } = {};
  if (req.method === "POST") {
    try {
      const parsed: unknown = await req.json();
      if (parsed && typeof parsed === "object") {
        body = parsed as { test?: boolean; itemId?: string; fireAt?: string };
      }
    } catch {
      body = {};
    }
  }

  const now = new Date();
  const nowIso = now.toISOString();
  let shabbatOptOut: Set<string> | null = null;
  if (envFlagEnabled(Deno.env.get("WHATSAPP_SHABBAT_MODE"), true) && isInsideShabbatQuiet(now)) {
    const { data, error } = await admin.from("users").select("id").eq("whatsapp_shabbat_mode_enabled", false);
    if (!error) {
      shabbatOptOut = new Set((data ?? []).map((row: { id: string }) => String(row.id)));
    } else if (error.code === "42703" || /does not exist|Could not find the column/i.test(error.message ?? "")) {
      shabbatOptOut = new Set();
    }
  }
  const holdShabbat = (userId: string) => shabbatOptOut != null && !shabbatOptOut.has(userId);
  let sent = 0;
  let pushed = 0;
  let digests = 0;
  const userCache = new Map<string, { user: ReminderUserRow; gateway: GatewayRow | null } | null>();
  const pushTokenCache = new Map<string, string[]>();
  /** Tokens whose app build presents headless reminders with buttons (see expo-push.ts). */
  const headlessTokenSet = new Set<string>();

  async function contextFor(userId: string) {
    if (userCache.has(userId)) return userCache.get(userId) ?? null;
    const [{ data: user }, { data: gateway }] = await Promise.all([
      admin
        .from("users")
        .select("phone, phone_verified, notify_whatsapp_group, whatsapp_capture_group_chat_id")
        .eq("id", userId)
        .maybeSingle(),
      admin
        .from("whatsapp_gateways")
        .select("instance_id, api_token, api_url")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    const packed = user
      ? {
          user: user as ReminderUserRow,
          gateway: (gateway as GatewayRow | null) ?? null,
        }
      : null;
    userCache.set(userId, packed);
    return packed;
  }

  async function tokensFor(userId: string): Promise<string[]> {
    const cached = pushTokenCache.get(userId);
    if (cached) return cached;
    const { data: user, error: userError } = await admin
      .from("users")
      .select("notify_in_app")
      .eq("id", userId)
      .maybeSingle();
    if (userError) {
      console.error("push preference read failed", userError.message);
      return [];
    }
    if (!pushAllowedByPreference(user?.notify_in_app)) {
      pushTokenCache.set(userId, []);
      return [];
    }
    // "*" so this keeps working before the push_format column exists.
    const { data, error } = await admin
      .from("user_push_tokens")
      .select("*")
      .eq("user_id", userId);
    if (error) {
      console.error("push token read failed", error.message);
      return [];
    }
    const rows = data ?? [];
    const tokens = uniqueExpoPushTokens(rows.map((row: { token: unknown }) => row.token));
    for (const token of headlessPushTokens(rows)) headlessTokenSet.add(token);
    pushTokenCache.set(userId, tokens);
    return tokens;
  }

  /** Merge the push stamp onto the latest metadata so a WhatsApp retry cannot send the phone alert again. */
  async function mergePushStamp(itemId: string, fireAt: string): Promise<void> {
    const { data, error } = await admin
      .from("mindtasker_items")
      .select("metadata")
      .eq("id", itemId)
      .maybeSingle();
    if (error) {
      console.error("push reminder stamp read failed", error.message);
      return;
    }
    const latest =
      data?.metadata && typeof data.metadata === "object"
        ? (data.metadata as Record<string, unknown>)
        : {};
    if (pushReminderFireStamp(latest) === fireAt) return;
    const { error: updateError } = await admin
      .from("mindtasker_items")
      .update({ metadata: withPushReminderStamp(latest, fireAt, true) })
      .eq("id", itemId);
    if (updateError) console.error("push reminder stamp failed", updateError.message);
  }

  let doneKey: Promise<Uint8Array | null> | null = null;
  /** Signed one-request «בוצע» token for task reminders. Null (old path) if signing fails. */
  async function doneTokenFor(userId: string, item: { id: string; is_actionable?: boolean | null }) {
    if (item.is_actionable === false) return null;
    doneKey ??= deriveReminderActionKey(SERVICE_ROLE).catch(() => null);
    const key = await doneKey;
    if (!key) return null;
    try {
      return await signReminderActionToken(key, {
        action: "done",
        userId,
        itemId: item.id,
        expiresAtSeconds: Math.floor(Date.now() / 1000) + REMINDER_ACTION_TOKEN_TTL_SECONDS,
      });
    } catch {
      return null;
    }
  }

  async function deliverItemPush(
    userId: string,
    item: { id: string; title: string; is_actionable?: boolean | null },
    notifyAt: string,
  ): Promise<boolean> {
    const tokens = await tokensFor(userId);
    if (tokens.length === 0) return false;
    const messages = buildItemReminderPushMessages(
      tokens,
      {
        id: item.id,
        title: item.title,
        notifyAt,
        isActionable: item.is_actionable,
        doneToken: await doneTokenFor(userId, item),
      },
      { headlessTokens: headlessTokenSet },
    );
    const result = await sendExpoPushMessages(messages, {
      accessToken: Deno.env.get("EXPO_ACCESS_TOKEN")?.trim() || undefined,
    });
    if (result.invalidTokens.length > 0) {
      const { error } = await admin
        .from("user_push_tokens")
        .delete()
        .eq("user_id", userId)
        .in("token", result.invalidTokens);
      if (error) console.error("push token revoke failed", error.message);
      pushTokenCache.set(
        userId,
        tokens.filter((token) => !result.invalidTokens.includes(token)),
      );
    }
    return result.delivered > 0;
  }

  async function deliver(
    context: { user: ReminderUserRow; gateway: GatewayRow | null },
    message: string,
  ): Promise<boolean> {
    const destination = resolveReminderDestination(context.user);
    if (destination.kind === "none") return false;
    if (destination.kind === "group") {
      if (!context.gateway) return false;
      await sendGreenApiChatMessage(context.gateway, destination.chatId, message);
      return true;
    }
    if (!context.gateway) return false;
    await sendGreenApiChatMessage(context.gateway, destination.phone, message);
    return true;
  }

  if (body.test === true && scopedUserId) {
    const context = await contextFor(scopedUserId);
    if (!context) return json({ error: "user_not_found" }, 404);
    const destination = resolveReminderDestination(context.user);
    if (destination.kind === "none") {
      return json({ error: "no_whatsapp_destination", sent: 0 }, 409);
    }
    try {
      const delivered = await deliver(
        context,
        "בדיקת תזכורת מ-BabiTk\n\nאם ההודעה הזו הגיעה — התזכורות לקבוצה/לוואטסאפ עובדות.",
      );
      return json({ ok: delivered, sent: delivered ? 1 : 0, test: true, destination: destination.kind });
    } catch (error) {
      console.error("test reminder send failed", error);
      return json(
        { error: error instanceof Error ? error.message : "send_failed", sent: 0 },
        502,
      );
    }
  }

  if (body.itemId && scopedUserId) {
    const { data: item, error: itemError } = await admin
      .from("mindtasker_items")
      .select("id, user_id, title, metadata, due_date, is_actionable")
      .eq("id", body.itemId)
      .eq("user_id", scopedUserId)
      .maybeSingle();
    if (itemError) return json({ error: itemError.message }, 500);
    if (!item) return json({ error: "item_not_found", sent: 0 }, 404);
    const metadata = (item.metadata ?? {}) as Record<string, unknown>;
    const fireAt =
      (typeof body.fireAt === "string" && body.fireAt.trim()) ||
      resolveItemNotifyAt(item) ||
      item.due_date;
    if (!fireAt) return json({ error: "no_notify_at", sent: 0 }, 409);
    if (whatsappReminderFireStamp(metadata) === fireAt) {
      return json({ ok: true, sent: 0, already: true });
    }
    const context = await contextFor(scopedUserId);
    if (!context) return json({ error: "user_not_found", sent: 0 }, 404);
    if (holdShabbat(scopedUserId)) return json({ ok: true, sent: 0, shabbat: true });
    try {
      const delivered = await deliver(
        context,
        buildWhatsAppReminderMessage(
          item.title,
          item.due_date ?? fireAt,
          item.is_actionable ? "task" : "note",
        ),
      );
      if (!delivered) {
        return json({ error: "no_whatsapp_destination", sent: 0 }, 409);
      }
      const { data: fresh } = await admin
        .from("mindtasker_items")
        .select("metadata")
        .eq("id", item.id)
        .maybeSingle();
      const latest =
        fresh?.metadata && typeof fresh.metadata === "object"
          ? (fresh.metadata as Record<string, unknown>)
          : metadata;
      await admin
        .from("mindtasker_items")
        .update({ metadata: stampWhatsAppReminderFireAt(latest, fireAt) })
        .eq("id", item.id);
      return json({ ok: true, sent: 1 });
    } catch (error) {
      console.error("reminder item send failed", error);
      return json(
        { error: error instanceof Error ? error.message : "send_failed", sent: 0 },
        502,
      );
    }
  }

  const nowMs = now.getTime();
  let itemsQuery = admin
    .from("mindtasker_items")
    .select("id, user_id, title, metadata, due_date, is_actionable")
    .in("status", ["inbox", "pending"])
    .is("deleted_at", null)
    .not("due_date", "is", null)
    .gte("due_date", reminderDueQueryFloorIso(nowMs))
    .lte("due_date", reminderDueQueryCutoffIso(nowMs));
  if (scopedUserId) itemsQuery = itemsQuery.eq("user_id", scopedUserId);

  const { data: items, error: itemsError } = await itemsQuery;
  if (itemsError) {
    return json({ error: itemsError.message }, 500);
  }

  for (const item of items ?? []) {
    const metadata = (item.metadata ?? {}) as Record<string, unknown>;
    if (metadata.reminder_sent === true) continue;
    const notifyAt = resolveItemNotifyAt(item);
    if (!notifyAt) continue;
    // Compare instants, not strings: notify_at may carry a +02:00 offset while nowIso is UTC.
    const notifyMs = Date.parse(notifyAt);
    if (!Number.isFinite(notifyMs) || notifyMs > nowMs) continue;
    if (isReminderOverdueBeyondWindow(notifyAt, nowMs)) continue;
    if (holdShabbat(item.user_id)) continue;

    // Phone alert is independent of WhatsApp. A failed or missing WhatsApp
    // destination must not block it, and a later WhatsApp retry must not send
    // a second push for the same notify instant.
    let metadataForWrite = metadata;
    if (shouldSendItemPush(metadata, notifyAt)) {
      try {
        const deliveredPush = await deliverItemPush(item.user_id, item, notifyAt);
        if (deliveredPush) {
          metadataForWrite = withPushReminderStamp(metadata, notifyAt, true);
          await mergePushStamp(item.id, notifyAt);
          pushed += 1;
        }
      } catch (error) {
        console.error(
          "push reminder failed",
          error instanceof Error ? error.message : "send_failed",
        );
      }
    }

    if (whatsappReminderFireStamp(metadata) === notifyAt) continue;
    const context = await contextFor(item.user_id);
    if (!context || holdShabbat(item.user_id)) continue;
    try {
      const delivered = await deliver(
        context,
        buildWhatsAppReminderMessage(
          item.title,
          item.due_date,
          item.is_actionable ? "task" : "note",
        ),
      );
      if (!delivered) continue;
      const after = patchAfterReminderSent(
        { due_date: item.due_date, metadata: metadataForWrite },
        notifyAt,
      );
      await admin
        .from("mindtasker_items")
        .update({
          ...(after.due_date !== undefined ? { due_date: after.due_date } : {}),
          metadata: stampWhatsAppReminderFireAt(after.metadata, notifyAt),
        })
        .eq("id", item.id);
      sent += 1;
    } catch (error) {
      console.error("reminder item send failed", error);
    }
  }

  let listsQuery = admin
    .from("task_lists")
    .select("id, user_id, name, reminder_at")
    .eq("status", "active")
    .is("deleted_at", null)
    .not("reminder_at", "is", null)
    .gte("reminder_at", reminderDueQueryFloorIso(nowMs))
    .lte("reminder_at", nowIso);
  if (scopedUserId) listsQuery = listsQuery.eq("user_id", scopedUserId);
  const { data: lists, error: listsError } = await listsQuery;
  if (listsError) {
    return json({ error: listsError.message, sent, pushed }, 500);
  }

  for (const list of lists ?? []) {
    const context = await contextFor(list.user_id);
    if (!context || holdShabbat(list.user_id)) continue;
    try {
      const delivered = await deliver(
        context,
        buildWhatsAppReminderMessage(list.name, list.reminder_at, "list"),
      );
      if (!delivered) continue;
      await admin
        .from("task_lists")
        .update({ reminder_at: null, updated_at: new Date().toISOString() })
        .eq("id", list.id);
      sent += 1;
    } catch (error) {
      console.error("reminder list send failed", error);
    }
  }

  if (!cron) {
    return json({ ok: true, sent, pushed, digests: 0 });
  }

  const hour = localHour(now);
  const digestDate = localDateKey(now);
  const slotKey = digestSlotKey(digestDate, hour);
  const weekdayNum = localWeekday(now);
  const digestSelect =
    "id, phone, phone_verified, notify_whatsapp_group, whatsapp_capture_group_chat_id, whatsapp_digest_hours, whatsapp_digest_days, whatsapp_digest_slots";
  const digestUsersQuery = admin.from("users").select(digestSelect).contains("whatsapp_digest_hours", [hour]);
  const { data: digestUsers, error: digestUsersError } = await digestUsersQuery;
  if (digestUsersError) {
    return json({ error: digestUsersError.message, sent, digests }, 500);
  }
  const dueWindow = digestDueWindowIso(now.getTime());

  for (const row of digestUsers ?? []) {
    if (holdShabbat(row.id)) continue;
    const hours = resolveDigestHours(row.whatsapp_digest_hours);
    if (!hours.includes(hour)) continue;
    if (!isDigestDayAllowed(weekdayNum, resolveDigestDays(row.whatsapp_digest_days))) continue;
    const already = Array.isArray(row.whatsapp_digest_slots) ? row.whatsapp_digest_slots : [];
    if (already.includes(slotKey)) continue;
    const context = await contextFor(row.id);
    if (!context) continue;
    const [{ data: userItems }, { data: userLists }] = await Promise.all([
      admin
        .from("mindtasker_items")
        .select("title, metadata, due_date, is_actionable")
        .eq("user_id", row.id)
        .in("status", ["inbox", "pending"])
        .is("deleted_at", null)
        .not("due_date", "is", null)
        .gte("due_date", dueWindow.start)
        .lte("due_date", dueWindow.end),
      admin
        .from("task_lists")
        .select("name, reminder_at")
        .eq("user_id", row.id)
        .eq("status", "active")
        .is("deleted_at", null)
        .not("reminder_at", "is", null),
    ]);
    const digestItems: DigestItem[] = [];
    for (const item of userItems ?? []) {
      const fireAt = resolveItemNotifyAt(item);
      if (!fireAt || !isSameLocalDay(fireAt, now)) continue;
      digestItems.push({
        kind: item.is_actionable ? "task" : "note",
        title: item.title,
        fireAt,
      });
    }
    for (const list of userLists ?? []) {
      if (!list.reminder_at || !isSameLocalDay(list.reminder_at, now)) continue;
      digestItems.push({ kind: "list", title: list.name, fireAt: list.reminder_at });
    }
    if (digestItems.length === 0) {
      continue;
    }
    try {
      const delivered = await deliver(context, buildWhatsAppDigestMessage(digestItems, digestDate));
      if (!delivered) continue;
      await admin
        .from("users")
        .update({ whatsapp_digest_slots: appendDigestSlot(already, slotKey, digestDate) })
        .eq("id", row.id);
      digests += 1;
    } catch (error) {
      console.error("digest send failed", error);
    }
  }

  let proactive = { briefings: 0, followups: 0 };
  try {
    proactive = await dispatchProactiveWhatsApp(admin, async (userId, message) => {
      const context = await contextFor(userId);
      if (!context) return false;
      return deliver(context, message);
    }, now);
  } catch (error) {
    console.error("proactive dispatch failed", error);
  }

  let notebookReminders = 0;
  if (cron) {
    try {
      const deliverTo = async (userId: string, message: string) => {
        const context = await contextFor(userId);
        if (!context) return false;
        return deliver(context, message);
      };
      ({ notebookReminders } = await dispatchNotebookReminders(admin, deliverTo, now, {
        enabled: envFlagEnabled(Deno.env.get("WHATSAPP_NOTEBOOK_REMINDER"), true),
        shabbatQuiet: envFlagEnabled(Deno.env.get("WHATSAPP_SHABBAT_MODE"), true) && isInsideShabbatQuiet(now),
      }));
    } catch (error) {
      console.error("notebook reminder dispatch failed", error);
    }
  }

  return json({ ok: true, sent, pushed, digests, ...proactive, notebookReminders });
}

Deno.serve(async (req) => {
  // Cron callers (pg_cron every 5 min, GitHub Actions backup) run one at a time,
  // so overlapping ticks can't double-send. User-scoped calls are not gated.
  if (!SUPABASE_URL || !SERVICE_ROLE || req.method === "OPTIONS" || !isCronAuth(req)) {
    return handleRequest(req);
  }
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return withCronLease(
    admin,
    REMINDERS_CRON_LEASE,
    REMINDERS_CRON_LEASE_TTL_SECONDS,
    () => handleRequest(req),
    () => json({ ok: true, skipped: "busy", sent: 0, digests: 0 }),
  );
});

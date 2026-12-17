/**
 * Pull recent WhatsApp capture-group texts into מחברת (inbox).
 * Used by whatsapp-green-connect (`action: "catchupInbox"`).
 *
 * Only messages newer than the user's watermark are eligible. A missing
 * watermark is set to now and this run imports nothing. A gateway that just
 * authorized (connected_at newer than the watermark) raises the watermark to
 * that moment so reconnect / the connect screen never backfills old history.
 * Imported ids are claimed in whatsapp_inbound_seen before insert. Bot-sent
 * and API messages are skipped.
 */

import {
  fetchGreenApiChatHistoryTexts,
  fetchGreenApiGroups,
  fetchGreenApiJournalTexts,
  isPersonalCaptureLabel,
  parseGroupChatId,
  pickMatchingGroup,
  preferredCaptureGroupFromItems,
  type GreenApiCreds,
  type GreenApiJournalText,
} from "./green-api-chats.ts";
import {
  advancedCatchupWatermarkIso,
  catchupLookbackMinutes,
  claimGroupMessage,
  GROUP_CATCHUP_MAX_INSERTS,
  isGroupMessageKnown,
  resolveGroupCatchupWatermark,
  selectNewGroupMessages,
  type CatchupFetchers,
} from "./whatsapp-group-catchup-cron.ts";

// deno-lint-ignore no-explicit-any
type AdminClient = { from: (table: string) => any };

export type CatchupGateway = {
  instance_id: string;
  api_token: string;
  api_url?: string | null;
  connected_at?: string | null;
};

export type GroupInboxCatchupOptions = {
  fetchers?: CatchupFetchers;
  nowMs?: number;
};

export type GroupInboxCatchupResult = {
  ok: true;
  catchup: true;
  boundChatId: string | null;
  scanned: number;
  inserted: number;
};

const HISTORY_COUNT = 80;
const EXISTING_ID_LIMIT = 500;
const UNBOUND_LOOKBACK_MINUTES = 15;

function asCreds(gateway: CatchupGateway): GreenApiCreds {
  return {
    instanceId: gateway.instance_id,
    apiToken: gateway.api_token,
    apiUrl: gateway.api_url ?? undefined,
  };
}

function titleFromText(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed.slice(0, 120) || "משימה מוואטסאפ";
}

async function loadCapture(
  admin: AdminClient,
  userId: string,
): Promise<{ chatId: string | null; name: string }> {
  const { data } = await admin
    .from("users")
    .select("whatsapp_capture_group_chat_id, whatsapp_capture_group_name")
    .eq("id", userId)
    .maybeSingle();
  return {
    chatId: parseGroupChatId(
      typeof data?.whatsapp_capture_group_chat_id === "string"
        ? data.whatsapp_capture_group_chat_id
        : "",
    ),
    name:
      typeof data?.whatsapp_capture_group_name === "string"
        ? data.whatsapp_capture_group_name.trim()
        : "",
  };
}

async function saveCapture(
  admin: AdminClient,
  userId: string,
  chatId: string,
  name: string,
): Promise<void> {
  const { error } = await admin
    .from("users")
    .update({
      whatsapp_capture_group_chat_id: chatId,
      whatsapp_capture_group_name: name || chatId,
      notify_whatsapp_group: true,
    })
    .eq("id", userId);
  if (error) throw new Error(error.message || "שמירת קבוצת הקליטה נכשלה");
}

async function bindCaptureGroup(
  admin: AdminClient,
  userId: string,
  creds: GreenApiCreds,
  journal: GreenApiJournalText[],
): Promise<string | null> {
  const current = await loadCapture(admin, userId);
  if (current.chatId) return current.chatId;

  const savedName = current.name;
  const { data: itemRows } = await admin
    .from("mindtasker_items")
    .select("title, metadata")
    .eq("user_id", userId)
    .limit(EXISTING_ID_LIMIT);
  const fromItems = preferredCaptureGroupFromItems(itemRows ?? []);
  if (fromItems?.chatId.endsWith("@g.us")) {
    const name =
      savedName && !isPersonalCaptureLabel(savedName)
        ? savedName
        : fromItems.name !== fromItems.chatId
          ? fromItems.name
          : savedName || "קבוצת קליטה";
    await saveCapture(admin, userId, fromItems.chatId, name);
    return fromItems.chatId;
  }

  if (savedName && !isPersonalCaptureLabel(savedName)) {
    try {
      const groups = await fetchGreenApiGroups(creds);
      const matched = pickMatchingGroup(groups, savedName);
      if (matched?.chatId.endsWith("@g.us")) {
        await saveCapture(admin, userId, matched.chatId, matched.name);
        return matched.chatId;
      }
    } catch {
      // fall through to journal names
    }
    const fromJournal = pickMatchingGroup(
      journal.map((row) => ({
        chatId: row.chatId,
        name: row.chatName || row.chatId,
      })),
      savedName,
    );
    if (fromJournal?.chatId.endsWith("@g.us")) {
      await saveCapture(admin, userId, fromJournal.chatId, fromJournal.name);
      return fromJournal.chatId;
    }
  }

  const outgoingGroups = [
    ...new Set(journal.filter((row) => row.outgoing).map((row) => row.chatId)),
  ];
  if (outgoingGroups.length === 1 && outgoingGroups[0]) {
    const named =
      journal.find((row) => row.chatId === outgoingGroups[0])?.chatName ??
      savedName ??
      outgoingGroups[0];
    await saveCapture(admin, userId, outgoingGroups[0], named);
    return outgoingGroups[0];
  }
  return null;
}

async function loadWatermarkIso(admin: AdminClient, userId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("users")
    .select("whatsapp_group_catchup_since")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message || "קריאת סימן הקליטה נכשלה");
  return typeof data?.whatsapp_group_catchup_since === "string"
    ? data.whatsapp_group_catchup_since
    : null;
}

async function writeWatermark(
  admin: AdminClient,
  userId: string,
  iso: string,
  onlyIfNull: boolean,
): Promise<void> {
  const update = admin.from("users").update({ whatsapp_group_catchup_since: iso }).eq("id", userId);
  const { error } = onlyIfNull
    ? await update.is("whatsapp_group_catchup_since", null)
    : await update;
  if (error) throw new Error(error.message || "עדכון סימן הקליטה נכשל");
}

export async function runWhatsAppGroupInboxCatchup(
  admin: AdminClient,
  userId: string,
  gateway: CatchupGateway,
  options: GroupInboxCatchupOptions = {},
): Promise<GroupInboxCatchupResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const fetchers: CatchupFetchers = options.fetchers ?? {
    journal: fetchGreenApiJournalTexts,
    history: fetchGreenApiChatHistoryTexts,
  };
  const creds = asCreds(gateway);
  const resolved = resolveGroupCatchupWatermark({
    sinceIso: await loadWatermarkIso(admin, userId),
    connectedAtIso: gateway.connected_at ?? null,
    nowMs,
  });
  if (resolved.writeIso) {
    await writeWatermark(admin, userId, resolved.writeIso, resolved.initializeOnly);
  }

  const lookbackMinutes = resolved.initializeOnly
    ? UNBOUND_LOOKBACK_MINUTES
    : catchupLookbackMinutes(resolved.sinceSec, nowSec);
  const journal = await fetchers.journal(creds, lookbackMinutes);
  const boundChatId = await bindCaptureGroup(admin, userId, creds, journal);
  if (resolved.initializeOnly || !boundChatId || !gateway.connected_at) {
    // No watermark, no capture group, or the session is not authorized yet.
    // Never pull the 7-day journal into the notebook from the connect screen.
    return { ok: true, catchup: true, boundChatId, scanned: 0, inserted: 0 };
  }

  const history = await fetchers.history(creds, boundChatId, HISTORY_COUNT);
  const rows = [...journal, ...history];
  const selected = selectNewGroupMessages(rows, {
    chatId: boundChatId,
    sinceSec: resolved.sinceSec,
    nowSec,
  });
  const fresh: GreenApiJournalText[] = [];
  for (const message of selected) {
    if (fresh.length >= GROUP_CATCHUP_MAX_INSERTS) break;
    if (await isGroupMessageKnown(admin, userId, message.messageId)) continue;
    if (!(await claimGroupMessage(admin, userId, message.messageId, "connect"))) continue;
    fresh.push(message);
  }
  if (fresh.length > 0) {
    const rowsToInsert = fresh.map((message, index) => ({
      user_id: userId,
      title: titleFromText(message.text),
      content: message.text,
      is_actionable: true,
      status: "inbox" as const,
      due_date: null,
      tags: [] as string[],
      metadata: {
        source: "whatsapp_text",
        whatsapp_message_id: message.messageId,
        chat_id: message.chatId,
        channel: "whatsapp",
        catchup: true,
        catchup_via: "connect",
      },
      sort_order: nowMs + index * 10,
      last_interacted_at: new Date(nowMs).toISOString(),
    }));
    const { error } = await admin.from("mindtasker_items").insert(rowsToInsert);
    if (error) {
      await admin
        .from("whatsapp_inbound_seen")
        .delete()
        .eq("user_id", userId)
        .eq("via", "connect")
        .in("message_id", fresh.map((message) => message.messageId));
      throw new Error(error.message || "שמירת משימות מהקבוצה נכשלה");
    }
  }
  if (rows.length > 0) {
    const hitCap = fresh.length >= GROUP_CATCHUP_MAX_INSERTS;
    const newestInsertedSec = fresh.length > 0 ? fresh[fresh.length - 1]!.timestamp : null;
    const next = advancedCatchupWatermarkIso({ nowMs, hitCap, newestInsertedSec });
    if (Date.parse(next) > resolved.sinceSec * 1000) {
      await writeWatermark(admin, userId, next, false);
    }
  }
  return {
    ok: true,
    catchup: true,
    boundChatId,
    scanned: selected.length,
    inserted: fresh.length,
  };
}

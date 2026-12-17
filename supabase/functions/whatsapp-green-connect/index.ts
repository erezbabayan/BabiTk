import "jsr:@supabase/functions-js/edge-runtime.d.ts";

import { createClient } from "npm:@supabase/supabase-js@2";

import {
  loadVoiceItemForUser,
  transcribeStoredVoiceItem,
  ingestRecordedAudio,
  interceptVoiceItemQuestion,
  type VoiceGatewayCredentials,
} from "../_shared/voice-ingest.ts";
import { interceptRecordedWhatsAppTranscript } from "../_shared/whatsapp-system-question-reply.ts";
import { needsVoiceTranscription } from "../_shared/voice-text.ts";
import { decodeAudioBase64, audioFileName } from "../_shared/hebrew-voice-asr.ts";
import { phoneFromWid, WHATSAPP_WELCOME_MESSAGE } from "../_shared/green-api-auth.ts";
import {
  pairAndPollPhone,
  probeGreenInstance,
  resolveConnectHint,
  restartGreenInstance,
  type GreenConnectProbe,
} from "../_shared/green-api-connect-mode.ts";
import { isSystemWhatsAppReply } from "../_shared/green-api.ts";
import { catchUpCaptureVoice } from "../_shared/whatsapp-history-catchup.ts";
import { fetchGreenApiGroups, unixTimestampSec } from "../_shared/green-api-chats.ts";
import { runWhatsAppGroupInboxCatchup } from "../_shared/whatsapp-group-inbox-catchup.ts";
import { noteTkActivity } from "../_shared/tk-activity.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PARTNER_TOKEN = Deno.env.get("GREEN_API_PARTNER_TOKEN")?.trim() ?? "";
const DEFAULT_GREEN_URL = "https://api.greenapi.com";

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

/** Token travels only in webhookUrlToken (Authorization header), never in the URL. */
function webhookPublicUrl(_webhookToken: string): string {
  return `${SUPABASE_URL}/functions/v1/whatsapp-green-webhook`;
}

function greenUrl(baseUrl: string, instanceId: string, method: string, token: string): string {
  const base = baseUrl.replace(/\/$/, "") || DEFAULT_GREEN_URL;
  return `${base}/waInstance${instanceId}/${method}/${token}`;
}

function newWebhookToken(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

function canAutoProvision(): boolean {
  return PARTNER_TOKEN.length > 8;
}

function instanceWidFromWaSettings(
  waJson: { wid?: string; phone?: string; chatId?: string },
  fallback: string | null,
): string | null {
  const phoneDigits = String(waJson.phone ?? "").replace(/\D/g, "");
  if (phoneDigits.length >= 10) return `${phoneDigits}@c.us`;
  const fallbackDigits = (fallback ?? "").replace(/\D/g, "");
  if (fallbackDigits.length >= 10 && !(fallback ?? "").endsWith("@lid")) {
    return fallback?.includes("@") ? fallback : `${fallbackDigits}@c.us`;
  }
  const wid = waJson.wid?.trim() || "";
  if (wid && !wid.endsWith("@lid")) return wid;
  return fallback;
}

async function backfillCaptureHistory(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  gateway: GatewayRow,
  webhookUrl: string,
): Promise<number> {
  const { data } = await supabase
    .from("users")
    .select("whatsapp_capture_group_chat_id, whatsapp_capture_group_name, whatsapp_group_catchup_since")
    .eq("id", userId)
    .maybeSingle();
  const capture = typeof data?.whatsapp_capture_group_chat_id === "string"
    ? data.whatsapp_capture_group_chat_id.trim()
    : "";
  const sinceMs = Date.parse(
    typeof data?.whatsapp_group_catchup_since === "string" ? data.whatsapp_group_catchup_since : "",
  );
  const sinceSec = Number.isFinite(sinceMs) ? Math.floor(sinceMs / 1000) : Math.floor(Date.now() / 1000);
  if (!capture.endsWith("@g.us") && !capture.endsWith("@c.us")) return 0;

  const histRes = await fetch(
    greenUrl(gateway.api_url, gateway.instance_id, "getChatHistory", gateway.api_token),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: capture, count: 25 }),
      signal: AbortSignal.timeout(12_000),
    },
  );
  const hist = await readJson(histRes);
  if (!Array.isArray(hist)) return 0;

  const digits = (gateway.instance_wid ?? "").replace(/\D/g, "");
  const wid =
    gateway.instance_wid && gateway.instance_wid.includes("@") && !gateway.instance_wid.endsWith("@lid")
      ? gateway.instance_wid
      : digits.length >= 10
        ? `${digits}@c.us`
        : gateway.instance_wid || "";
  const chatName =
    typeof data?.whatsapp_capture_group_name === "string"
      ? data.whatsapp_capture_group_name
      : "";

  let ingested = 0;
  for (const row of hist) {
    if (!row || typeof row !== "object") continue;
    const item = row as {
      idMessage?: string;
      typeMessage?: string;
      type?: string;
      textMessage?: string;
      caption?: string;
      downloadUrl?: string;
      mimeType?: string;
      fileName?: string;
      sendByApi?: boolean;
      timestamp?: number | string;
      extendedTextMessage?: { text?: string };
    };
    if (item.sendByApi === true) continue;
    const timestamp = unixTimestampSec(item.timestamp);
    if (!(timestamp > sinceSec)) continue;
    const messageId = item.idMessage?.trim() ?? "";
    if (!messageId) continue;
    const isAudio =
      item.typeMessage === "audioMessage" || item.typeMessage === "pttMessage";
    const isImage =
      item.typeMessage === "imageMessage" ||
      (item.typeMessage === "documentMessage" &&
        (String(item.mimeType || "").startsWith("image/") ||
          /\.(jpe?g|png|gif|webp|heic|bmp)$/i.test(item.fileName || "")));
    const text = (
      item.textMessage ||
      item.caption ||
      item.extendedTextMessage?.text ||
      ""
    ).trim();
    if (!isAudio && !isImage) {
      if (!text || isSystemWhatsAppReply(text)) continue;
      if (
        item.typeMessage &&
        item.typeMessage !== "textMessage" &&
        item.typeMessage !== "extendedTextMessage" &&
        item.typeMessage !== "quotedMessage"
      ) {
        continue;
      }
    }
    const typeWebhook =
      item.type === "incoming" ? "incomingMessageReceived" : "outgoingMessageReceived";
    const payload = isAudio
      ? {
          typeWebhook,
          idMessage: messageId,
          instanceData: { idInstance: gateway.instance_id, wid },
          senderData: { chatId: capture, sender: wid, chatName },
          messageData: {
            typeMessage: "audioMessage",
            fileMessageData: {
              downloadUrl: item.downloadUrl,
              mimeType: item.mimeType || "audio/ogg",
              fileName: item.fileName,
            },
          },
        }
      : isImage
        ? {
            typeWebhook,
            idMessage: messageId,
            instanceData: { idInstance: gateway.instance_id, wid },
            senderData: { chatId: capture, sender: wid, chatName },
            messageData: {
              typeMessage: "imageMessage",
              fileMessageData: {
                downloadUrl: item.downloadUrl,
                mimeType: item.mimeType || "image/jpeg",
                fileName: item.fileName,
                caption: item.caption,
              },
            },
          }
      : {
          typeWebhook,
          idMessage: messageId,
          instanceData: { idInstance: gateway.instance_id, wid },
          senderData: { chatId: capture, sender: wid, chatName },
          messageData: {
            typeMessage: "textMessage",
            textMessageData: { textMessage: text },
          },
        };
    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${gateway.webhook_token ?? ""}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(isAudio || isImage ? 12_000 : 8_000),
      });
      const body = (await readJson(response)) as {
        scheduled?: unknown[];
        answered?: unknown[];
      };
      if (
        response.ok &&
        ((Array.isArray(body.scheduled) && body.scheduled.length > 0) ||
          (isAudio && Array.isArray(body.answered) && body.answered.length > 0))
      ) {
        ingested += 1;
      }
    } catch (error) {
      console.error("capture backfill row failed", error);
    }
  }
  return ingested;
}

interface GatewayRow {
  instance_id: string;
  api_token: string;
  api_url: string;
  webhook_token: string | null;
  instance_wid: string | null;
  last_state: string | null;
  connected_at: string | null;
}

interface ConnectStatus {
  configured: boolean;
  authorized: boolean;
  stateInstance: string | null;
  qrBase64: string | null;
  qrPageUrl: string | null;
  instanceId: string | null;
  webhookUrl: string;
  webhookConfigured: boolean;
  hint: string;
  ok?: boolean;
  pairingCode: string | null;
  pairingPhone: string | null;
  linkedPhone: string | null;
  welcomeSent: boolean;
  canAutoProvision: boolean;
  stateLabel: string;
  needsRestart: boolean;
  qrType: string | null;
}

function emptyStatus(partial: Partial<ConnectStatus> = {}): ConnectStatus {
  return {
    configured: false,
    authorized: false,
    stateInstance: null,
    qrBase64: null,
    qrPageUrl: null,
    instanceId: null,
    webhookUrl: `${SUPABASE_URL}/functions/v1/whatsapp-green-webhook`,
    webhookConfigured: false,
    hint: canAutoProvision()
      ? "הזינו מספר וואטסאפ או סרקו QR — נחבר את המכשיר."
      : "צרו instance חינמי ב-GREEN-API והדביקו Instance ID ו-API Token (פעם אחת).",
    pairingCode: null,
    pairingPhone: null,
    linkedPhone: null,
    welcomeSent: false,
    canAutoProvision: canAutoProvision(),
    stateLabel: "אין חיבור",
    needsRestart: false,
    qrType: null,
    ...partial,
  };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function configureWebhook(
  gateway: GatewayRow,
  webhookUrl: string,
): Promise<{ ok: boolean; saveSettings: unknown }> {
  const url = greenUrl(
    gateway.api_url,
    gateway.instance_id,
    "setSettings",
    gateway.api_token,
  );
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      webhookUrl,
      webhookUrlToken: gateway.webhook_token || "",
      incomingWebhook: "yes",
      outgoingWebhook: "yes",
      outgoingMessageWebhook: "yes",
      enableMessagesHistory: "yes",
      outgoingAPIMessageWebhook: "no",
      stateWebhook: "yes",
      keepOnlineStatus: "yes",
      markIncomingMessagesReaded: "no",
      markIncomingMessagesReadedOnReply: "no",
    }),
  });
  const saveSettings = await readJson(response);
  return { ok: response.ok, saveSettings };
}

async function sendWelcomeMessage(gateway: GatewayRow, digits: string): Promise<boolean> {
  const url = greenUrl(gateway.api_url, gateway.instance_id, "sendMessage", gateway.api_token);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: `${digits}@c.us`,
      message: WHATSAPP_WELCOME_MESSAGE,
    }),
  });
  return response.ok;
}

async function linkUserPhone(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  _linkedPhone: string,
): Promise<void> {
  const { data } = await supabase
    .from("users")
    .select("phone,phone_verified,whatsapp_capture_group_chat_id,whatsapp_capture_group_name")
    .eq("id", userId)
    .maybeSingle();
  const row = (data ?? null) as {
    phone?: string | null;
    phone_verified?: boolean;
    whatsapp_capture_group_chat_id?: string | null;
    whatsapp_capture_group_name?: string | null;
  } | null;
  if (!row?.phone_verified || !row.phone) return;
  if (row.whatsapp_capture_group_chat_id) return;
  const digits = row.phone.replace(/\D/g, "");
  if (digits.length < 10) return;
  const patch: Record<string, unknown> = {
    whatsapp_capture_group_chat_id: `${digits}@c.us`,
    whatsapp_capture_group_name: row.whatsapp_capture_group_name ?? "הודעה לעצמי (BabiTk)",
  };
  const { error } = await supabase.from("users").update(patch).eq("id", userId);
  if (error) {
    console.error("whatsapp phone link failed", error.message);
  }
}

async function raiseGroupCatchupWatermark(userId: string, iso: string): Promise<void> {
  if (!SERVICE_ROLE) return;
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await admin.from("users").update({ whatsapp_group_catchup_since: iso }).eq("id", userId);
  if (error) console.error("catchup watermark reset failed", error.message);
}

async function readConnectStatus(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  gateway: GatewayRow,
  webhookUrl: string,
  webhookConfigured: boolean,
  extras: {
    pairingCode?: string | null;
    pairingPhone?: string | null;
    pairingFailureHint?: string | null;
    sendWelcome?: boolean;
    includeQr?: boolean;
    mode?: string | null;
    action?: string;
    probe?: GreenConnectProbe;
  } = {},
): Promise<ConnectStatus> {
  const qrPageUrl = `https://qr.green-api.com/waInstance${gateway.instance_id}/${gateway.api_token}`;
  const probe =
    extras.probe ??
    (await probeGreenInstance({
      apiUrl: gateway.api_url,
      instanceId: gateway.instance_id,
      apiToken: gateway.api_token,
      action: extras.action ?? "status",
      includeQr: extras.includeQr,
      mode: extras.mode,
    }));
  const stateInstance = probe.stateInstance;
  const authorized = probe.authorized;
  const qrBase64 = probe.qrBase64;

  let instanceWid = gateway.instance_wid;
  if (authorized) {
    const waRes = await fetch(
      greenUrl(gateway.api_url, gateway.instance_id, "getWaSettings", gateway.api_token),
    );
    const waJson = (await readJson(waRes)) as {
      wid?: string;
      phone?: string;
      chatId?: string;
    };
    instanceWid = instanceWidFromWaSettings(waJson, gateway.instance_wid);
  }

  const linkedPhone = phoneFromWid(instanceWid) ?? extras.pairingPhone ?? null;
  let welcomeSent = false;
  const shouldWelcome = authorized && Boolean(linkedPhone) && (extras.sendWelcome || !gateway.connected_at);
  if (shouldWelcome && linkedPhone) {
    welcomeSent = await sendWelcomeMessage(gateway, linkedPhone.replace(/\D/g, ""));
    await linkUserPhone(supabase, userId, linkedPhone);
  } else if (authorized && linkedPhone) {
    await linkUserPhone(supabase, userId, linkedPhone);
  }

  await supabase
    .from("whatsapp_gateways")
    .update({
      last_state: stateInstance,
      instance_wid: instanceWid,
      connected_at: authorized
        ? gateway.connected_at || new Date().toISOString()
        : null,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId);

  return {
    configured: true,
    authorized,
    stateInstance,
    qrBase64,
    qrPageUrl,
    instanceId: gateway.instance_id,
    webhookUrl,
    webhookConfigured,
    hint: resolveConnectHint({
      probeHint: probe.hint,
      authorized,
      welcomeSent,
      needsRestart: probe.needsRestart,
      pairingCode: extras.pairingCode ?? null,
      pairingFailureHint: extras.pairingFailureHint ?? null,
    }),
    ok: true,
    pairingCode: extras.pairingCode ?? null,
    pairingPhone: extras.pairingPhone ?? null,
    linkedPhone,
    welcomeSent,
    canAutoProvision: canAutoProvision(),
    stateLabel: probe.stateLabel,
    needsRestart: probe.needsRestart,
    qrType: probe.qrType,
  };
}

async function loadGateway(
  supabase: ReturnType<typeof createClient>,
  userId: string,
): Promise<GatewayRow | null> {
  const { data } = await supabase
    .from("whatsapp_gateways")
    .select("instance_id,api_token,api_url,webhook_token,instance_wid,last_state,connected_at")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as GatewayRow | null) ?? null;
}

async function saveGatewayRow(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  row: {
    instanceId: string;
    apiToken: string;
    apiUrl: string;
    webhookToken: string;
  },
): Promise<GatewayRow> {
  const payload = {
    user_id: userId,
    provider: "green-api",
    instance_id: row.instanceId,
    api_token: row.apiToken,
    api_url: row.apiUrl,
    webhook_token: row.webhookToken,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase
    .from("whatsapp_gateways")
    .upsert(payload, { onConflict: "user_id" })
    .select("instance_id,api_token,api_url,webhook_token,instance_wid,last_state,connected_at")
    .single();
  if (error || !data) {
    throw new Error(error?.message || "שמירת החיבור נכשלה");
  }
  return data as GatewayRow;
}

async function createPartnerInstance(
  supabase: ReturnType<typeof createClient>,
  userId: string,
): Promise<GatewayRow | null> {
  if (!canAutoProvision()) return null;
  const webhookToken = newWebhookToken();
  const webhookUrl = webhookPublicUrl(webhookToken);
  const response = await fetch(
    `https://api.green-api.com/partner/createInstance/${PARTNER_TOKEN}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: `BabiTk ${userId.slice(0, 8)}`,
        webhookUrl,
        webhookUrlToken: webhookToken,
        incomingWebhook: "yes",
        outgoingWebhook: "yes",
        outgoingMessageWebhook: "yes",
        enableMessagesHistory: "yes",
        stateWebhook: "yes",
        keepOnlineStatus: "yes",
      }),
    },
  );
  const created = (await readJson(response)) as {
    idInstance?: number | string;
    apiTokenInstance?: string;
  };
  const instanceId = created.idInstance != null ? String(created.idInstance).trim() : "";
  const apiToken = created.apiTokenInstance?.trim() ?? "";
  if (!response.ok || !instanceId || !apiToken) {
    console.error("GREEN-API createInstance failed", created);
    return null;
  }
  const gateway = await saveGatewayRow(supabase, userId, {
    instanceId,
    apiToken,
    apiUrl: DEFAULT_GREEN_URL,
    webhookToken,
  });
  await configureWebhook(gateway, webhookUrl);
  return gateway;
}

async function ensureGateway(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  existing: GatewayRow | null,
): Promise<GatewayRow | null> {
  if (existing) return existing;
  return await createPartnerInstance(supabase, userId);
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return json({ ok: true });
  }
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "not_authenticated" }, 401);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return json({ error: "not_authenticated" }, 401);
  }
  const userId = userData.user.id;
  // Silent usage log for a signed-in settings request (fire-and-forget,
  // never throws, response unchanged).
  noteTkActivity(userId, "whatsapp_setup");

  let action = "status";
  let itemId = "";
  let audioBase64 = "";
  let mimeType = "audio/webm";
  let fileName = "";
  let durationSeconds: number | undefined;
  let phone = "";
  let transcript = "";
  let promptHint = "";
  let includeQr: boolean | undefined;
  let mode: string | null = null;
  try {
    const body = (await req.json()) as {
      action?: string;
      itemId?: string;
      audioBase64?: string;
      mimeType?: string;
      fileName?: string;
      durationSeconds?: number;
      phone?: string;
      transcript?: string;
      text?: string;
      promptHint?: string;
      includeQr?: boolean;
      mode?: string;
    };
    if (typeof body.action === "string" && body.action.trim()) {
      action = body.action.trim();
    }
    if (typeof body.itemId === "string") {
      itemId = body.itemId.trim();
    }
    if (typeof body.audioBase64 === "string") {
      audioBase64 = body.audioBase64;
    }
    if (typeof body.mimeType === "string" && body.mimeType.trim()) {
      mimeType = body.mimeType.trim();
    }
    if (typeof body.fileName === "string") {
      fileName = body.fileName.trim();
    }
    if (typeof body.durationSeconds === "number" && Number.isFinite(body.durationSeconds)) {
      durationSeconds = Math.max(1, Math.round(body.durationSeconds));
    }
    if (typeof body.phone === "string") {
      phone = body.phone.trim();
    }
    if (typeof body.transcript === "string") {
      transcript = body.transcript.trim();
    } else if (typeof body.text === "string") {
      transcript = body.text.trim();
    }
    if (typeof body.promptHint === "string") {
      promptHint = body.promptHint.trim();
    }
    if (typeof body.includeQr === "boolean") {
      includeQr = body.includeQr;
    }
    if (typeof body.mode === "string" && body.mode.trim()) {
      mode = body.mode.trim();
    }
  } catch {
    action = "status";
  }

  let gateway = await loadGateway(supabase, userId);

  if (action === "replyVoiceQuestion") {
    if (!transcript) {
      return json({ error: "transcript_required" }, 400);
    }
    if (!SERVICE_ROLE) {
      return json({ error: "missing_supabase_env" }, 500);
    }
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminGateway =
      (gateway as VoiceGatewayCredentials | null) ??
      ((
        await admin
          .from("whatsapp_gateways")
          .select("instance_id,api_token,api_url")
          .eq("user_id", userId)
          .maybeSingle()
      ).data as VoiceGatewayCredentials | null);
    if (itemId) {
      const row = await loadVoiceItemForUser(admin, userId, itemId);
      if (row) {
        const handled = await interceptVoiceItemQuestion(
          admin,
          row,
          { title: transcript, content: transcript, rawText: transcript },
          adminGateway,
        );
        return json({
          ok: true,
          answered: handled,
          itemId: handled ? undefined : row.id,
          title: transcript,
          content: transcript,
        });
      }
    }
    const handled = await interceptRecordedWhatsAppTranscript({
      supabase: admin,
      userId,
      chatId: "",
      messageId: `app-voice-${Date.now()}`,
      sourceType: "whatsapp_voice",
      gateway: adminGateway,
      rawText: transcript,
    });
    return json({
      ok: true,
      answered: handled,
      title: transcript,
      content: transcript,
    });
  }

  if (action === "ingestVoice") {
    if (!audioBase64) {
      return json({ error: "audio_required" }, 400);
    }
    if (!SERVICE_ROLE) {
      return json({ error: "missing_supabase_env" }, 500);
    }
    let bytes: Uint8Array;
    try {
      bytes = decodeAudioBase64(audioBase64);
    } catch (error) {
      return json(
        { error: "invalid_audio", reason: error instanceof Error ? error.message : "decode_failed" },
        400,
      );
    }
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    try {
      const result = await ingestRecordedAudio(admin, userId, {
        bytes,
        mimeType,
        fileName: fileName || audioFileName(`rec-${Date.now()}`, mimeType),
        durationSeconds,
        promptHint: promptHint || undefined,
      });
      return json({
        ok: true,
        answered: result.answered === true,
        itemId: result.itemId,
        title: result.title,
        content: result.content,
        text: result.content,
      });
    } catch (error) {
      return json(
        {
          error: "transcription_failed",
          reason: error instanceof Error ? error.message : "unknown",
        },
        502,
      );
    }
  }

  if (action === "transcribeItem") {
    if (!itemId) {
      return json({ error: "item_id_required" }, 400);
    }
    if (!SERVICE_ROLE) {
      return json({ error: "missing_supabase_env" }, 500);
    }
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const row = await loadVoiceItemForUser(admin, userId, itemId);
    if (!row) {
      return json({ error: "item_not_found" }, 404);
    }
    const { data: adminGateway } = await admin
      .from("whatsapp_gateways")
      .select("instance_id,api_token,api_url")
      .eq("user_id", userId)
      .maybeSingle();
    const resolvedGateway =
      (adminGateway as VoiceGatewayCredentials | null) ??
      (gateway as VoiceGatewayCredentials | null);
    if (!needsVoiceTranscription(row.title, row.content)) {
      const handled = await interceptVoiceItemQuestion(
        admin,
        row,
        { title: row.title, content: row.content, rawText: row.content },
        resolvedGateway,
      );
      if (handled) {
        return json({
          ok: true,
          answered: true,
          title: row.title,
          content: row.content,
        });
      }
      return json({
        ok: true,
        itemId: row.id,
        title: row.title,
        content: row.content,
        alreadyTranscribed: true,
      });
    }
    try {
      const transcribed = await transcribeStoredVoiceItem(
        admin,
        row,
        (adminGateway as VoiceGatewayCredentials | null) ??
          (gateway as VoiceGatewayCredentials | null),
        { manual: true },
      );
      return json({
        ok: true,
        answered: transcribed.answered === true,
        itemId: transcribed.answered ? undefined : row.id,
        title: transcribed.title,
        content: transcribed.content,
      });
    } catch (error) {
      return json(
        {
          error: "transcription_failed",
          reason: error instanceof Error ? error.message : "unknown",
        },
        502,
      );
    }
  }

  if (action === "listGroups") {
    if (!gateway) {
      return json({
        ok: false,
        groups: [],
        reason: "חברו וואטסאפ קודם",
      });
    }
    try {
      const groups = await fetchGreenApiGroups({
        instanceId: gateway.instance_id,
        apiToken: gateway.api_token,
        apiUrl: gateway.api_url,
      });
      return json({ ok: true, groups });
    } catch (error) {
      return json({
        ok: false,
        groups: [],
        reason: error instanceof Error ? error.message : "טעינת קבוצות נכשלה",
      });
    }
  }

  if (action === "catchupInbox") {
    if (!gateway) {
      return json({
        ok: false,
        catchup: true,
        boundChatId: null,
        scanned: 0,
        inserted: 0,
        reason: "חברו וואטסאפ קודם",
      });
    }
    if (!SERVICE_ROLE) {
      return json({ error: "missing_supabase_env" }, 500);
    }
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    try {
      const result = await runWhatsAppGroupInboxCatchup(admin, userId, gateway);
      return json(result);
    } catch (error) {
      return json(
        {
          ok: false,
          catchup: true,
          boundChatId: null,
          scanned: 0,
          inserted: 0,
          reason: error instanceof Error ? error.message : "משיכת המשימות מהקבוצה נכשלה",
        },
        502,
      );
    }
  }

  if (action === "ensureInstance" || action === "pairingCode") {
    try {
      gateway = await ensureGateway(supabase, userId, gateway);
    } catch (error) {
      return json(
        emptyStatus({
          hint: error instanceof Error ? error.message : "יצירת חיבור וואטסאפ נכשלה",
        }),
      );
    }
  }

  if (!gateway) {
    return json(
      emptyStatus({
        hint: canAutoProvision()
          ? "לא הצלחנו לפתוח חיבור אוטומטי. נסו שוב, או הזינו מפתחות GREEN-API."
          : "צרו instance חינמי ב-GREEN-API והדביקו Instance ID ו-API Token (פעם אחת).",
      }),
    );
  }

  const webhookUrl = webhookPublicUrl(gateway.webhook_token || "missing");
  let webhookConfigured = action !== "configureWebhook";
  if (action === "configureWebhook") {
    const result = await configureWebhook(gateway, webhookUrl);
    webhookConfigured = result.ok;
  }

  if (action === "reboot") {
    const restart = await restartGreenInstance({
      apiUrl: gateway.api_url,
      instanceId: gateway.instance_id,
      apiToken: gateway.api_token,
    });
    const status = await readConnectStatus(supabase, userId, gateway, webhookUrl, webhookConfigured, {
      action: "reboot",
      includeQr: false,
      mode: "phone",
    });
    return json({
      ...status,
      hint: restart.hint,
      needsRestart: restart.authorized ? false : status.needsRestart,
    });
  }

  if (action === "pairingCode") {
    if (!phone) {
      return json({ error: "הזינו מספר וואטסאפ", hint: "הזינו מספר וואטסאפ" }, 400);
    }
    let pairing;
    try {
      pairing = await pairAndPollPhone({
        apiUrl: gateway.api_url,
        instanceId: gateway.instance_id,
        apiToken: gateway.api_token,
        phone,
      });
    } catch (error) {
      return json(
        {
          error: "pairing_failed",
          hint: error instanceof Error ? error.message : "מספר טלפון לא תקין",
        },
        400,
      );
    }
    const status = await readConnectStatus(supabase, userId, gateway, webhookUrl, webhookConfigured, {
      pairingCode: pairing.code,
      pairingPhone: pairing.pairingPhone,
      pairingFailureHint: pairing.code ? null : pairing.hint,
      includeQr: false,
      mode: "phone",
      action: "pairingCode",
      probe: pairing.probe,
    });
    return json({
      ...status,
      pairingCode: pairing.code,
      pairingPhone: pairing.pairingPhone,
    });
  }

  const wasConnected = Boolean(gateway.connected_at);
  const status = await readConnectStatus(supabase, userId, gateway, webhookUrl, webhookConfigured, {
    sendWelcome: action === "sendWelcome",
    includeQr: action === "sendWelcome" ? false : includeQr,
    mode: action === "sendWelcome" ? "phone" : mode,
    action,
  });
  const justAuthorized = status.authorized && !wasConnected;
  if (justAuthorized) {
    // Reconnect must not replay weeks of capture-group history into the notebook.
    await raiseGroupCatchupWatermark(userId, new Date().toISOString());
  }
  const shouldBackfill =
    status.authorized &&
    (action === "configureWebhook" ||
      action === "ensureInstance" ||
      action === "sendWelcome" ||
      !wasConnected);
  if (shouldBackfill) {
    try {
      await configureWebhook(gateway, webhookUrl);
      const latest = (await loadGateway(supabase, userId)) ?? gateway;
      await backfillCaptureHistory(supabase, userId, latest, webhookUrl);
      await catchUpCaptureVoice({
        supabase,
        userId,
        gateway: latest,
        transcribe: true,
        count: 15,
      });
    } catch (error) {
      console.error("whatsapp capture backfill failed", error);
    }
  }
  return json(status);
});

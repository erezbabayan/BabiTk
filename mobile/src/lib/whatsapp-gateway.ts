import { requireSupabase } from "./supabase";

export interface WhatsAppGatewayRow {
  instance_id: string;
  api_url: string;
  last_state: string | null;
  instance_wid: string | null;
  connected_at: string | null;
  updated_at: string;
}

export type GreenConnectAction =
  | "status"
  | "configureWebhook"
  | "pairingCode"
  | "sendWelcome"
  | "ensureInstance"
  | "reboot";

export interface GreenConnectStatus {
  configured: boolean;
  authorized: boolean;
  stateInstance: string | null;
  qrBase64: string | null;
  qrPageUrl: string | null;
  instanceId: string | null;
  webhookUrl: string;
  webhookConfigured?: boolean;
  hint: string;
  ok?: boolean;
  pairingCode?: string | null;
  pairingPhone?: string | null;
  linkedPhone?: string | null;
  welcomeSent?: boolean;
  canAutoProvision?: boolean;
  stateLabel?: string;
  needsRestart?: boolean;
  qrType?: string | null;
}

function newWebhookToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function currentAccessToken(): Promise<string | null> {
  const supabase = requireSupabase();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.access_token) {
      return sessionData.session.access_token;
    }
    await sleep(150);
  }
  return null;
}

export async function currentUserId(): Promise<string | null> {
  const supabase = requireSupabase();
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user.id) {
    return sessionData.session.user.id;
  }
  const { data, error } = await supabase.auth.getUser();
  if (!error && data.user?.id) {
    return data.user.id;
  }
  const token = await currentAccessToken();
  if (!token) return null;
  const { data: retry } = await supabase.auth.getSession();
  return retry.session?.user.id ?? null;
}

export async function loadWhatsAppGateway(): Promise<WhatsAppGatewayRow | null> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) return null;
  const { data, error } = await supabase
    .from("whatsapp_gateways")
    .select("instance_id,api_url,last_state,instance_wid,connected_at,updated_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as WhatsAppGatewayRow | null) ?? null;
}

export async function saveWhatsAppGateway(input: {
  instanceId: string;
  apiToken: string;
  apiUrl?: string;
}): Promise<WhatsAppGatewayRow> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");

  const instanceId = input.instanceId.trim();
  const apiToken = input.apiToken.trim();
  const apiUrl = (input.apiUrl?.trim() || "https://api.greenapi.com").replace(/\/$/, "");
  if (!/^\d+$/.test(instanceId)) {
    throw new Error("Instance ID חייב להיות מספר מ-GREEN-API Console");
  }
  if (apiToken.length < 8) {
    throw new Error("API Token לא תקין");
  }

  const { data: existing } = await supabase
    .from("whatsapp_gateways")
    .select("webhook_token")
    .eq("user_id", userId)
    .maybeSingle();
  const existingToken =
    existing && typeof (existing as { webhook_token?: string }).webhook_token === "string"
      ? (existing as { webhook_token: string }).webhook_token
      : "";

  const row = {
    user_id: userId,
    provider: "green-api",
    instance_id: instanceId,
    api_token: apiToken,
    api_url: apiUrl,
    webhook_token: existingToken || newWebhookToken(),
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from("whatsapp_gateways")
    .upsert(row, { onConflict: "user_id" })
    .select("instance_id,api_url,last_state,instance_wid,connected_at,updated_at")
    .single();
  if (error) throw new Error(error.message);
  return data as WhatsAppGatewayRow;
}

export async function clearWhatsAppGateway(): Promise<void> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase.from("whatsapp_gateways").delete().eq("user_id", userId);
  if (error) throw new Error(error.message);
}

export async function loadWhatsAppNotifyPrefs(): Promise<{
  notifyWhatsAppGroup: boolean;
  captureGroupChatId: string | null;
  captureGroupName: string | null;
  digestHours: number[];
  digestDays: "weekdays" | "everyday";
}> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) {
    return {
      notifyWhatsAppGroup: false,
      captureGroupChatId: null,
      captureGroupName: null,
      digestHours: [9],
      digestDays: "everyday",
    };
  }
  const { data, error } = await supabase
    .from("users")
    .select(
      "notify_whatsapp_group,whatsapp_capture_group_chat_id,whatsapp_capture_group_name,whatsapp_digest_hours,whatsapp_digest_days",
    )
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = (data ?? null) as {
    notify_whatsapp_group?: boolean;
    whatsapp_capture_group_chat_id?: string | null;
    whatsapp_capture_group_name?: string | null;
    whatsapp_digest_hours?: number[] | null;
    whatsapp_digest_days?: string | null;
  } | null;
  const hours = Array.isArray(row?.whatsapp_digest_hours)
    ? row.whatsapp_digest_hours.filter(
        (hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23,
      )
    : [];
  return {
    notifyWhatsAppGroup: row?.notify_whatsapp_group === true,
    captureGroupChatId:
      typeof row?.whatsapp_capture_group_chat_id === "string"
        ? row.whatsapp_capture_group_chat_id
        : null,
    captureGroupName:
      typeof row?.whatsapp_capture_group_name === "string" ? row.whatsapp_capture_group_name : null,
    digestHours: hours.length > 0 ? hours.slice(0, 3) : [9],
    digestDays: row?.whatsapp_digest_days === "weekdays" ? "weekdays" : "everyday",
  };
}

export async function saveNotifyWhatsAppGroup(enabled: boolean): Promise<void> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase
    .from("users")
    .update({ notify_whatsapp_group: enabled })
    .eq("id", userId);
  if (error) throw new Error(error.message);
}

export async function saveWhatsAppDigestHours(hours: number[]): Promise<void> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase
    .from("users")
    .update({ whatsapp_digest_hours: hours })
    .eq("id", userId);
  if (error) throw new Error(error.message);
}

export type ProactiveWhatsAppPrefs = {
  morningEnabled: boolean;
  morningHour: number;
  followUpEnabled: boolean;
  followUpHour: number;
  weeklyEnabled?: boolean;
  shabbatModeEnabled?: boolean;
};

export async function loadProactiveWhatsAppPrefs(): Promise<ProactiveWhatsAppPrefs | null> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) return null;
  const base =
    "whatsapp_morning_briefing_enabled, whatsapp_morning_briefing_hour, whatsapp_followup_enabled, whatsapp_followup_hour";
  const missing = (message: string) => /does not exist|Could not find the column|PGRST204/i.test(message);
  let extended = true;
  let { data, error } = await supabase
    .from("users")
    .select(`${base}, whatsapp_weekly_summary_enabled, whatsapp_shabbat_mode_enabled`)
    .eq("id", userId)
    .maybeSingle();
  if (error && missing(error.message)) {
    extended = false;
    ({ data, error } = await supabase.from("users").select(base).eq("id", userId).maybeSingle());
  }
  if (error) {
    if (missing(error.message)) return null;
    throw new Error(error.message);
  }
  const row = (data ?? {}) as Record<string, unknown>;
  const hour = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : fallback;
  };
  return {
    morningEnabled: row.whatsapp_morning_briefing_enabled === true,
    morningHour: hour(row.whatsapp_morning_briefing_hour, 7),
    followUpEnabled: row.whatsapp_followup_enabled === true,
    followUpHour: hour(row.whatsapp_followup_hour, 20),
    ...(extended
      ? {
          weeklyEnabled: row.whatsapp_weekly_summary_enabled === true,
          shabbatModeEnabled: row.whatsapp_shabbat_mode_enabled !== false,
        }
      : {}),
  };
}

export async function saveProactiveWhatsAppPrefs(
  patch: Partial<ProactiveWhatsAppPrefs>,
): Promise<void> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");
  const row: Record<string, unknown> = {};
  if (patch.morningEnabled !== undefined) row.whatsapp_morning_briefing_enabled = patch.morningEnabled;
  if (patch.morningHour !== undefined) row.whatsapp_morning_briefing_hour = patch.morningHour;
  if (patch.followUpEnabled !== undefined) row.whatsapp_followup_enabled = patch.followUpEnabled;
  if (patch.followUpHour !== undefined) row.whatsapp_followup_hour = patch.followUpHour;
  if (patch.weeklyEnabled !== undefined) row.whatsapp_weekly_summary_enabled = patch.weeklyEnabled;
  if (patch.shabbatModeEnabled !== undefined) row.whatsapp_shabbat_mode_enabled = patch.shabbatModeEnabled;
  const { error } = await supabase.from("users").update(row).eq("id", userId);
  if (error) throw new Error(error.message);
}

export async function saveWhatsAppDigestDays(days: "weekdays" | "everyday"): Promise<void> {
  const supabase = requireSupabase();
  const userId = await currentUserId();
  if (!userId) throw new Error("Not authenticated");
  const { error } = await supabase
    .from("users")
    .update({ whatsapp_digest_days: days })
    .eq("id", userId);
  if (error) throw new Error(error.message);
}

export async function invokeGreenConnect(
  action: GreenConnectAction,
  extra?: { phone?: string; includeQr?: boolean; mode?: "qr" | "phone" },
): Promise<GreenConnectStatus> {
  const supabase = requireSupabase();
  const accessToken = await currentAccessToken();
  if (!accessToken) {
    throw new Error("Not authenticated");
  }
  const { data, error } = await supabase.functions.invoke("whatsapp-green-connect", {
    headers: { Authorization: `Bearer ${accessToken}` },
    body: {
      action,
      ...(extra?.phone ? { phone: extra.phone } : {}),
      ...(typeof extra?.includeQr === "boolean" ? { includeQr: extra.includeQr } : {}),
      ...(extra?.mode ? { mode: extra.mode } : {}),
    },
  });
  if (error) {
    throw new Error(error.message || "קריאת סטטוס GREEN-API נכשלה");
  }
  if (data && typeof data === "object" && "error" in data && (data as { error?: string }).error) {
    throw new Error(String((data as { error: string }).error));
  }
  return data as GreenConnectStatus;
}

/**
 * Short-lived signed token for the Android reminder «בוצע» button.
 *
 * The headless reminder push carries it; the phone posts it to the
 * reminder-action edge function with ONE request, without touching its
 * Supabase session (no token refresh, no SecureStore). An expired access token
 * in a frozen background process is what made the old session path fail.
 *
 * Token: v1.<userId>.<expUnixSeconds>.<base64url(HMAC-SHA256)>
 * Signed message binds version, action, user id, item id and expiry.
 * Key: HMAC-SHA256(server secret, domain label) — derived from an existing
 * edge secret (service role key), so no new secret is needed. Never logged.
 */
import { timingSafeEqualString } from "./safe-compare.ts";

export const REMINDER_ACTION_TOKEN_VERSION = "v1";
export const REMINDER_ACTION_KEY_LABEL = "babitk/reminder-action/v1";
/** Long enough for a reminder that sits in the tray for a while; short enough to be useless later. */
export const REMINDER_ACTION_TOKEN_TTL_SECONDS = 72 * 60 * 60;

export type ReminderTokenAction = "done";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

/** Domain-separated signing key, so the raw server secret is never the HMAC key itself. */
export async function deriveReminderActionKey(serverSecret: string): Promise<Uint8Array> {
  const secret = serverSecret.trim();
  if (secret.length < 16) throw new Error("reminder action key: server secret missing");
  return hmac(new TextEncoder().encode(secret), REMINDER_ACTION_KEY_LABEL);
}

function signedMessage(action: ReminderTokenAction, userId: string, itemId: string, exp: number): string {
  return `${REMINDER_ACTION_TOKEN_VERSION}|${action}|${userId.toLowerCase()}|${itemId.toLowerCase()}|${exp}`;
}

export async function signReminderActionToken(
  key: Uint8Array,
  claim: { action: ReminderTokenAction; userId: string; itemId: string; expiresAtSeconds: number },
): Promise<string> {
  const exp = Math.floor(claim.expiresAtSeconds);
  const sig = await hmac(key, signedMessage(claim.action, claim.userId, claim.itemId, exp));
  return `${REMINDER_ACTION_TOKEN_VERSION}.${claim.userId.toLowerCase()}.${exp}.${bytesToBase64Url(sig)}`;
}

export type ReminderTokenCheck =
  | { ok: true; userId: string; itemId: string; exp: number }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export async function verifyReminderActionToken(
  key: Uint8Array,
  token: unknown,
  expected: { action: ReminderTokenAction; itemId: unknown },
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<ReminderTokenCheck> {
  if (typeof token !== "string" || token.length > 512) return { ok: false, reason: "malformed" };
  const itemId = typeof expected.itemId === "string" ? expected.itemId.trim().toLowerCase() : "";
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== REMINDER_ACTION_TOKEN_VERSION) {
    return { ok: false, reason: "malformed" };
  }
  const userId = parts[1] ?? "";
  const expRaw = parts[2] ?? "";
  const sig = parts[3] ?? "";
  if (!UUID_RE.test(userId) || !UUID_RE.test(itemId) || !/^\d{1,12}$/.test(expRaw) || !sig) {
    return { ok: false, reason: "malformed" };
  }
  const exp = Number(expRaw);
  const expectedSig = bytesToBase64Url(
    await hmac(key, signedMessage(expected.action, userId, itemId, exp)),
  );
  // Check the signature before expiry so timing does not reveal which part failed first.
  if (!timingSafeEqualString(sig, expectedSig)) return { ok: false, reason: "bad_signature" };
  if (exp < nowSeconds) return { ok: false, reason: "expired" };
  return { ok: true, userId: userId.toLowerCase(), itemId, exp };
}

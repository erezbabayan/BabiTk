import {
  parseAuthorizationCodeResponse,
  phoneDigitsForGreenApi,
  WHATSAPP_PAIRING_HINT,
  WHATSAPP_SCAN_HINT,
} from "./green-api-auth.ts";

const DEFAULT_GREEN_URL = "https://api.greenapi.com";

/** States where a QR request cannot authorize the instance and may fight another login. */
const SKIP_QR_STATES = new Set(["authorized", "starting", "sleepMode", "blocked", "yellowCard"]);

export interface GreenConnectTarget {
  apiUrl: string;
  instanceId: string;
  apiToken: string;
  fetchImpl?: typeof fetch;
}

export interface GreenConnectProbe {
  stateInstance: string | null;
  authorized: boolean;
  qrBase64: string | null;
  qrType: string | null;
  qrMessage: string | null;
  needsRestart: boolean;
  stateLabel: string;
  hint: string;
  /** Green-API method names this call actually requested, in order. */
  methods: string[];
}

export function greenInstanceUrl(
  apiUrl: string,
  instanceId: string,
  method: string,
  apiToken: string,
): string {
  const base = apiUrl.replace(/\/$/, "") || DEFAULT_GREEN_URL;
  return `${base}/waInstance${instanceId}/${method}/${apiToken}`;
}

export function greenMethodName(url: string): string {
  const match = url.match(/waInstance[^/]+\/([^/]+)\//);
  return match?.[1] ?? "unknown";
}

/**
 * QR and phone-code login must not run together. Green-API drops the phone
 * code when `qr` is requested. Phone pairing, phone-mode polls, and reboot
 * never fetch a QR. A QR is fetched only for an explicit QR login while the
 * instance is actually waiting for a scan (`notAuthorized` or unknown).
 */
export function shouldFetchQr(input: {
  action: string;
  includeQr?: boolean;
  mode?: string | null;
  stateInstance: string | null;
}): boolean {
  if (input.action === "pairingCode" || input.action === "reboot") return false;
  if (input.mode === "phone" || input.includeQr === false) return false;
  if (input.stateInstance && SKIP_QR_STATES.has(input.stateInstance)) return false;
  if (input.mode === "qr" || input.includeQr === true) return true;
  if (input.mode == null && input.includeQr == null) return true;
  return false;
}

export function parseQrPayload(raw: unknown): {
  qrBase64: string | null;
  qrType: string | null;
  qrMessage: string | null;
} {
  if (!raw || typeof raw !== "object") {
    return { qrBase64: null, qrType: null, qrMessage: null };
  }
  const record = raw as { type?: unknown; message?: unknown };
  const qrType = typeof record.type === "string" ? record.type : null;
  const message = typeof record.message === "string" ? record.message : null;
  if (qrType === "qrCode" && message) {
    return { qrBase64: message, qrType: "qrCode", qrMessage: null };
  }
  return { qrBase64: null, qrType, qrMessage: message };
}

export function hebrewStateLabel(stateInstance: string | null): string {
  switch (stateInstance) {
    case "authorized":
      return "מחובר";
    case "notAuthorized":
      return "לא מחובר";
    case "starting":
      return "החיבור עולה";
    case "sleepMode":
      return "הטלפון לא זמין";
    case "blocked":
      return "חסום";
    case "yellowCard":
      return "הגבלה זמנית";
    default:
      return "לא ידוע";
  }
}

function qrNeedsRestart(qrType: string | null): boolean {
  return (
    qrType === "error" ||
    qrType === "alreadyLogged" ||
    qrType === "timeout" ||
    qrType === "passkeyRequired"
  );
}

export function describeGreenConnectState(input: {
  stateInstance: string | null;
  qrType: string | null;
  qrMessage: string | null;
  mode?: string | null;
  stateKnown: boolean;
}): { hint: string; needsRestart: boolean; stateLabel: string } {
  const stateLabel = hebrewStateLabel(input.stateInstance);
  if (!input.stateKnown) {
    return {
      stateLabel,
      needsRestart: false,
      hint: "לא הצלחנו לקרוא את מצב החיבור. נסו שוב.",
    };
  }
  if (input.stateInstance === "authorized") {
    return {
      stateLabel,
      needsRestart: false,
      hint: "הוואטסאפ מחובר. שלחו הודעה לקבוצת הקליטה או «הודעה לעצמי».",
    };
  }
  if (input.stateInstance === "starting") {
    return {
      stateLabel,
      needsRestart: true,
      hint: "החיבור עולה כרגע, ולכן אי אפשר ליצור QR או קוד. לחצו «אתחל חיבור» והמתינו שיסיים לעלות.",
    };
  }
  if (input.stateInstance === "sleepMode") {
    return {
      stateLabel,
      needsRestart: false,
      hint: "הטלפון לא מחובר לרשת. פתחו את וואטסאפ במכשיר המקושר.",
    };
  }
  if (input.stateInstance === "blocked") {
    return {
      stateLabel,
      needsRestart: false,
      hint: "החיבור חסום אצל GREEN-API. אי אפשר לסרוק QR עד שהחסימה מוסרת.",
    };
  }
  if (input.stateInstance === "yellowCard") {
    return {
      stateLabel,
      needsRestart: false,
      hint: "וואטסאפ הגביל את החיבור זמנית. נסו שוב מאוחר יותר.",
    };
  }

  const staleAuth =
    input.qrType === "alreadyLogged" ||
    (input.qrType === "error" &&
      /log\s*out|already auth|has auth/i.test(input.qrMessage ?? ""));
  if (staleAuth) {
    return {
      stateLabel,
      needsRestart: true,
      hint: "נשארו נתוני התחברות ישנים, ולכן אין QR. לחצו «אתחל חיבור» ואז סרקו או בקשו קוד חדש.",
    };
  }
  if (qrNeedsRestart(input.qrType)) {
    return {
      stateLabel,
      needsRestart: true,
      hint:
        input.qrType === "timeout"
          ? "יצירת ה-QR נכשלה (פסק זמן). נסו שוב, או לחצו «אתחל חיבור»."
          : "לא הצלחנו ליצור QR. נסו שוב, או לחצו «אתחל חיבור».",
    };
  }
  if (input.mode === "phone") {
    return { stateLabel, needsRestart: false, hint: WHATSAPP_PAIRING_HINT };
  }
  return { stateLabel, needsRestart: false, hint: WHATSAPP_SCAN_HINT };
}

export function resolveConnectHint(input: {
  probeHint: string;
  authorized: boolean;
  welcomeSent: boolean;
  needsRestart: boolean;
  pairingCode: string | null;
  pairingFailureHint: string | null;
}): string {
  if (input.authorized) {
    return input.welcomeSent
      ? "הוואטסאפ מחובר. נשלחה הודעת אישור לוואטסאפ."
      : "הוואטסאפ מחובר. שלחו הודעה לקבוצת הקליטה או «הודעה לעצמי».";
  }
  if (input.pairingFailureHint && !input.pairingCode) return input.pairingFailureHint;
  if (input.pairingCode && !input.needsRestart) return WHATSAPP_PAIRING_HINT;
  return input.probeHint;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function callGreen(
  target: GreenConnectTarget,
  method: string,
  init?: RequestInit,
): Promise<{ ok: boolean; body: unknown; method: string }> {
  const fetchImpl = target.fetchImpl ?? fetch;
  const response = await fetchImpl(greenInstanceUrl(target.apiUrl, target.instanceId, method, target.apiToken), {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(method === "getAuthorizationCode" ? 35_000 : 12_000),
  });
  return { ok: response.ok, body: await readBody(response), method };
}

export async function probeGreenInstance(
  input: GreenConnectTarget & {
    action: string;
    includeQr?: boolean;
    mode?: string | null;
  },
): Promise<GreenConnectProbe> {
  const methods: string[] = [];
  let stateInstance: string | null = null;
  let stateKnown = false;
  try {
    const state = await callGreen(input, "getStateInstance");
    methods.push(state.method);
    const record = state.body as { stateInstance?: unknown };
    if (state.ok && typeof record?.stateInstance === "string") {
      stateInstance = record.stateInstance;
      stateKnown = true;
    }
  } catch {
    methods.push("getStateInstance");
  }

  let qrBase64: string | null = null;
  let qrType: string | null = null;
  let qrMessage: string | null = null;
  if (
    shouldFetchQr({
      action: input.action,
      includeQr: input.includeQr,
      mode: input.mode,
      stateInstance,
    })
  ) {
    try {
      const qr = await callGreen(input, "qr");
      methods.push(qr.method);
      const parsed = parseQrPayload(qr.body);
      qrBase64 = parsed.qrBase64;
      qrType = parsed.qrType;
      qrMessage = parsed.qrMessage;
      if (!qr.ok && !qrType) qrType = "error";
    } catch {
      methods.push("qr");
      qrType = "timeout";
      qrMessage = "timeout";
    }
  }

  const described = describeGreenConnectState({
    stateInstance,
    qrType,
    qrMessage,
    mode: input.mode,
    stateKnown,
  });
  return {
    stateInstance,
    authorized: stateInstance === "authorized",
    qrBase64,
    qrType,
    qrMessage,
    needsRestart: described.needsRestart,
    stateLabel: described.stateLabel,
    hint: described.hint,
    methods,
  };
}

export async function requestGreenPairingCode(
  input: GreenConnectTarget & { phone: string },
): Promise<{ code: string | null; pairingPhone: string; hint: string; methods: string[] }> {
  const digits = phoneDigitsForGreenApi(input.phone);
  const pairingPhone = `+${digits}`;
  const methods: string[] = [];
  try {
    const response = await callGreen(input, "getAuthorizationCode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: digits }),
    });
    methods.push(response.method);
    const parsed = parseAuthorizationCodeResponse(response.body);
    if (!parsed.ok) {
      const reason =
        response.body &&
        typeof response.body === "object" &&
        "error" in response.body &&
        typeof (response.body as { error?: unknown }).error === "string"
          ? (response.body as { error: string }).error
          : "לא הצלחנו להפיק קוד חיבור. נסו סריקת QR במחשב.";
      return { code: null, pairingPhone, hint: reason, methods };
    }
    return { code: parsed.code, pairingPhone, hint: WHATSAPP_PAIRING_HINT, methods };
  } catch (error) {
    methods.push("getAuthorizationCode");
    return {
      code: null,
      pairingPhone,
      hint: error instanceof Error ? error.message : "לא הצלחנו להפיק קוד חיבור. נסו סריקת QR במחשב.",
      methods,
    };
  }
}

/** Issue a phone code, then read state only. Never calls `qr`. */
export async function pairAndPollPhone(
  input: GreenConnectTarget & { phone: string },
): Promise<{
  code: string | null;
  pairingPhone: string;
  hint: string;
  probe: GreenConnectProbe;
  methods: string[];
}> {
  const pairing = await requestGreenPairingCode(input);
  const probe = await probeGreenInstance({
    ...input,
    action: "pairingCode",
    includeQr: false,
    mode: "phone",
  });
  return {
    code: pairing.code,
    pairingPhone: pairing.pairingPhone,
    hint: pairing.hint,
    probe,
    methods: [...pairing.methods, ...probe.methods],
  };
}

/**
 * Logout + reboot only while the instance is not authorized.
 * A live `authorized` session is left untouched.
 * Does not request a QR.
 */
export async function restartGreenInstance(
  input: GreenConnectTarget,
): Promise<{ restarted: boolean; authorized: boolean; hint: string; methods: string[] }> {
  const methods: string[] = [];
  let stateInstance: string | null = null;
  try {
    const state = await callGreen(input, "getStateInstance");
    methods.push(state.method);
    const record = state.body as { stateInstance?: unknown };
    if (state.ok && typeof record?.stateInstance === "string") {
      stateInstance = record.stateInstance;
    }
  } catch {
    methods.push("getStateInstance");
    return {
      restarted: false,
      authorized: false,
      hint: "לא הצלחנו לקרוא את מצב החיבור, ולכן לא אתחלנו.",
      methods,
    };
  }
  if (stateInstance === "authorized") {
    return {
      restarted: false,
      authorized: true,
      hint: "הוואטסאפ מחובר. לא אתחלנו, כדי לא לנתק חיבור פעיל.",
      methods,
    };
  }
  try {
    const logout = await callGreen(input, "logout");
    methods.push(logout.method);
  } catch {
    methods.push("logout");
  }
  try {
    const reboot = await callGreen(input, "reboot");
    methods.push(reboot.method);
  } catch {
    methods.push("reboot");
    return {
      restarted: false,
      authorized: false,
      hint: "אתחול החיבור נכשל. נסו שוב בעוד רגע.",
      methods,
    };
  }
  return {
    restarted: true,
    authorized: false,
    hint: "החיבור אותחל. המתינו שיעלה, ואז סרקו QR או בקשו קוד חדש.",
    methods,
  };
}

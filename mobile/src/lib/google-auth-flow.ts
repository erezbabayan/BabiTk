/**
 * Pure decisions for Android Google sign-in.
 * The native chooser is Play Services; the browser path is the fallback.
 * Kept free of React Native imports so Node can test it.
 */

/** Chrome Custom Tab package. Used only when that browser is installed. */
export const ANDROID_CHROME_PACKAGE = "com.android.chrome";

/**
 * A return to the foreground shorter than this is the custom tab opening,
 * not the user finishing login.
 */
export const ANDROID_BROWSER_FLICKER_MS = 500;

/**
 * After a real return, wait this long for `mindtasker://auth-callback`.
 * The link often arrives after AppState is already "active".
 */
export const ANDROID_BROWSER_RETURN_GRACE_MS = 2500;

/** GoogleSignInStatusCodes.SIGN_IN_CANCELLED */
export const GOOGLE_SIGN_IN_CANCELLED = "12501";
/** CommonStatusCodes.DEVELOPER_ERROR — package / SHA-1 not registered yet. */
export const GOOGLE_DEVELOPER_ERROR = "10";
/** GoogleSignInStatusCodes.SIGN_IN_FAILED */
export const GOOGLE_SIGN_IN_FAILED = "12500";
/** GoogleSignInStatusCodes.SIGN_IN_CURRENTLY_IN_PROGRESS */
export const GOOGLE_SIGN_IN_IN_PROGRESS = "12502";
/** CommonStatusCodes.INTERNAL_ERROR */
export const GOOGLE_INTERNAL_ERROR = "8";
/** CommonStatusCodes.NETWORK_ERROR */
export const GOOGLE_NETWORK_ERROR = "7";

const EXPO_GO = "storeClient";

export type NativeGoogleOutcome = "cancel" | "fallback" | "busy" | "fail";

export function looksLikeGoogleWebClientId(value: string | null | undefined): boolean {
  const id = (value ?? "").trim();
  if (id.length < 30 || /\s/.test(id)) return false;
  if (!id.endsWith(".apps.googleusercontent.com")) return false;
  if (/your-client|placeholder|YOUR_ID/i.test(id)) return false;
  return true;
}

export function isExpoGo(executionEnvironment: string | null | undefined): boolean {
  return executionEnvironment === EXPO_GO;
}

/** Native account chooser only on an Android dev/release build with a web client id. */
export function shouldUseNativeGoogleSignIn(input: {
  platform: string;
  webClientId: string | null | undefined;
  executionEnvironment: string | null | undefined;
}): boolean {
  if (input.platform !== "android") return false;
  if (isExpoGo(input.executionEnvironment)) return false;
  return looksLikeGoogleWebClientId(input.webClientId);
}

export function preferredAndroidBrowserPackage(
  browsers:
    | {
        browserPackages?: readonly string[] | null;
        servicePackages?: readonly string[] | null;
      }
    | null
    | undefined,
): string | undefined {
  const names = [...(browsers?.browserPackages ?? []), ...(browsers?.servicePackages ?? [])];
  return names.includes(ANDROID_CHROME_PACKAGE) ? ANDROID_CHROME_PACKAGE : undefined;
}

/**
 * True when `url` is the auth redirect, including query, hash, or a trailing slash.
 * A longer host such as `auth-callback-evil` does not match.
 */
export function isGoogleAuthCallback(url: string, redirectTo: string): boolean {
  const candidate = url.trim();
  const expected = redirectTo.trim();
  if (!candidate || !expected) return false;
  if (!candidate.startsWith(expected)) return false;
  const next = candidate.charAt(expected.length);
  return next === "" || next === "?" || next === "#" || next === "/";
}

export function readNativeError(error: unknown): { code?: string; message?: string } {
  if (typeof error === "string") return { message: error };
  if (typeof error !== "object" || error === null) return {};
  const record = error as { code?: unknown; message?: unknown };
  return {
    code: typeof record.code === "string" || typeof record.code === "number" ? String(record.code) : undefined,
    message: typeof record.message === "string" ? record.message : undefined,
  };
}

export function classifyNativeGoogleFailure(error: unknown): NativeGoogleOutcome {
  const { code, message } = readNativeError(error);
  const normalized = (code ?? "").trim();
  const upper = normalized.toUpperCase();
  const lowerMessage = (message ?? "").toLowerCase();

  if (
    upper === "SIGN_IN_CANCELLED" ||
    normalized === GOOGLE_SIGN_IN_CANCELLED ||
    upper === "-5" ||
    lowerMessage.includes("sign_in_cancelled") ||
    lowerMessage.includes("the user canceled") ||
    lowerMessage.includes("the user cancelled")
  ) {
    return "cancel";
  }

  if (
    upper === "ASYNC_OP_IN_PROGRESS" ||
    upper === "IN_PROGRESS" ||
    normalized === GOOGLE_SIGN_IN_IN_PROGRESS
  ) {
    return "busy";
  }

  if (
    upper === "PLAY_SERVICES_NOT_AVAILABLE" ||
    upper === "NULL_PRESENTER" ||
    upper === "DEVELOPER_ERROR" ||
    normalized === GOOGLE_DEVELOPER_ERROR ||
    normalized === GOOGLE_SIGN_IN_FAILED ||
    normalized === GOOGLE_INTERNAL_ERROR ||
    lowerMessage.includes("developer_error") ||
    lowerMessage.includes("play services") ||
    lowerMessage.includes("apiclient is null") ||
    lowerMessage.includes("could not be found") ||
    lowerMessage.includes("native module") ||
    lowerMessage.includes("not linked") ||
    lowerMessage.includes("rngooglesignin") ||
    lowerMessage.includes("turbo module")
  ) {
    return "fallback";
  }

  if (normalized === GOOGLE_NETWORK_ERROR || lowerMessage.includes("network")) {
    return "fail";
  }

  if (!normalized && !message) return "fallback";
  return "fail";
}

export type AndroidBrowserPhase =
  | { kind: "idle" }
  | { kind: "away"; since: number }
  | { kind: "returned"; at: number }
  | { kind: "done" };

export type AndroidBrowserEvent =
  | { type: "url"; url: string }
  | { type: "app-state"; state: string; now: number }
  | { type: "grace-elapsed" }
  | { type: "open-failed" };

export type AndroidBrowserEffect =
  | { type: "arm-grace" }
  | { type: "clear-grace" }
  | { type: "success"; url: string }
  | { type: "cancel" }
  | { type: "dismiss" };

export function initialAndroidBrowserPhase(): AndroidBrowserPhase {
  return { kind: "idle" };
}

/**
 * Tracks the custom-tab visit. A deep link always wins. A cancel timer is
 * armed only after the app was in the background long enough to be a real
 * visit, and it is dropped if the app goes back to the browser.
 */
export function reduceAndroidBrowser(
  phase: AndroidBrowserPhase,
  event: AndroidBrowserEvent,
  redirectTo: string,
): { phase: AndroidBrowserPhase; effects: AndroidBrowserEffect[] } {
  if (phase.kind === "done") return { phase, effects: [] };

  if (event.type === "open-failed") {
    return { phase: { kind: "done" }, effects: [{ type: "dismiss" }] };
  }

  if (event.type === "url") {
    if (!isGoogleAuthCallback(event.url, redirectTo)) return { phase, effects: [] };
    return {
      phase: { kind: "done" },
      effects: [{ type: "clear-grace" }, { type: "success", url: event.url }],
    };
  }

  if (event.type === "grace-elapsed") {
    if (phase.kind !== "returned") return { phase, effects: [] };
    return { phase: { kind: "done" }, effects: [{ type: "cancel" }] };
  }

  if (event.state === "background" || event.state === "inactive") {
    if (phase.kind === "away") return { phase, effects: [] };
    return {
      phase: { kind: "away", since: event.now },
      effects: phase.kind === "returned" ? [{ type: "clear-grace" }] : [],
    };
  }

  if (event.state !== "active" || phase.kind !== "away") return { phase, effects: [] };

  if (event.now - phase.since < ANDROID_BROWSER_FLICKER_MS) {
    return { phase: { kind: "idle" }, effects: [] };
  }

  return { phase: { kind: "returned", at: event.now }, effects: [{ type: "arm-grace" }] };
}

export type NativeGoogleSignInClient<T> = {
  configure: (options: {
    webClientId: string;
    scopes: string[];
    offlineAccess: boolean;
  }) => void;
  signOut: () => Promise<unknown>;
  hasPlayServices: (options: { showPlayServicesUpdateDialog: boolean }) => Promise<unknown>;
  signIn: () => Promise<T>;
};

/**
 * Drops the account Play Services would reuse. A missing session or a thrown
 * sign-out must not block the chooser or the app sign-out that follows.
 */
export async function clearNativeGoogleSession(signOut: () => Promise<unknown>): Promise<void> {
  try {
    await signOut().catch(() => {});
  } catch {
    // signOut can throw before it returns a promise when Play Services is missing.
  }
}

/**
 * Configure, clear the cached account, then open the chooser.
 * signOut runs only after configure and always before signIn.
 */
export async function requestNativeGoogleSignIn<T>(
  google: NativeGoogleSignInClient<T>,
  webClientId: string,
): Promise<T> {
  google.configure({
    webClientId,
    scopes: ["email", "profile"],
    offlineAccess: false,
  });
  await clearNativeGoogleSession(() => google.signOut());
  await google.hasPlayServices({ showPlayServicesUpdateDialog: false });
  return google.signIn();
}

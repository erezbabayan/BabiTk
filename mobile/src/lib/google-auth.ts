import * as Linking from "expo-linking";
import * as QueryParams from "expo-auth-session/build/QueryParams";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { AppState, Platform } from "react-native";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  ANDROID_BROWSER_RETURN_GRACE_MS,
  classifyNativeGoogleFailure,
  clearNativeGoogleSession,
  initialAndroidBrowserPhase,
  preferredAndroidBrowserPackage,
  reduceAndroidBrowser,
  requestNativeGoogleSignIn,
  shouldUseNativeGoogleSignIn,
  type AndroidBrowserEffect,
  type AndroidBrowserEvent,
  type AndroidBrowserPhase,
} from "./google-auth-flow";

WebBrowser.maybeCompleteAuthSession();

/** Exact redirect. A bare `mindtasker:///` loses the auth code on Android. */
export const GOOGLE_REDIRECT_URL = "mindtasker://auth-callback";

const GOOGLE_CANCELLED_MESSAGE = "ההתחברות עם Google בוטלה.";
const GOOGLE_FAILED_MESSAGE = "התחברות Google נכשלה. נסו שוב.";
const GOOGLE_BUSY_MESSAGE = "התחברות Google כבר מתבצעת. נסו שוב.";

class GoogleSignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleSignInError";
  }
}

function googleError(error: unknown): GoogleSignInError {
  return new GoogleSignInError(formatGoogleError(error));
}

function formatGoogleError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const lower = raw.toLowerCase();
  if (lower.includes("provider is not enabled") || lower.includes("unsupported provider")) {
    return "התחברות Google עדיין לא הופעלה בשרת. צריך Client ID ו-Secret ב-Supabase.";
  }
  if (lower.includes("already registered") || lower.includes("already been registered") || lower.includes("email already")) {
    return "כבר יש חשבון עם האימייל הזה. היכנסו עם סיסמה, ואז אפשר לקשר Google.";
  }
  if (lower.includes("nonce")) {
    return "התחברות Google נכשלה. ב-Supabase צריך לסמן Skip nonce check אצל ספק Google.";
  }
  if (lower.includes("audience") || lower.includes("unacceptable")) {
    return "התחברות Google נכשלה. מזהה הלקוח של Google לא תואם להגדרה ב-Supabase.";
  }
  if (lower.includes("code verifier") || lower.includes("pkce") || lower.includes("bad_oauth_state")) {
    return "פג תוקף החיבור ל-Google. נסו שוב מאותו אפליקציה.";
  }
  if (raw && raw.length < 180 && !raw.includes("{")) {
    return `התחברות Google נכשלה: ${raw}`;
  }
  return GOOGLE_FAILED_MESSAGE;
}

type BrowserResult =
  | { type: "success"; url: string }
  | { type: "cancel" }
  | { type: "dismiss" };

type GoogleSignInModule = typeof import("@react-native-google-signin/google-signin");

function googleWebClientId(): string {
  return process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? "";
}

function nativeGoogleReady(): boolean {
  return shouldUseNativeGoogleSignIn({
    platform: Platform.OS,
    webClientId: googleWebClientId(),
    executionEnvironment: Constants.executionEnvironment,
  });
}

/**
 * Play Services account chooser. The package autolinks in the Android release
 * build; its Expo plugin is not used because that plugin either requires
 * google-services.json or an iOS URL scheme this app does not have.
 * Import is deferred so Expo Go and a missing native module fall back to the browser.
 */
async function signInWithNativeGoogle(supabase: SupabaseClient): Promise<"ok" | "cancel" | "fallback"> {
  let googleSignIn: GoogleSignInModule;
  try {
    googleSignIn = await import("@react-native-google-signin/google-signin");
  } catch {
    return "fallback";
  }

  const webClientId = googleWebClientId();
  try {
    // signOut after configure forces the Play Services account picker.
    const response = await requestNativeGoogleSignIn(googleSignIn.GoogleSignin, webClientId);
    if (response.type !== "success") return "cancel";
    const idToken = response.data.idToken;
    if (!idToken) return "fallback";

    const { error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: idToken,
    });
    if (error) throw googleError(error);
    return "ok";
  } catch (error) {
    if (error instanceof GoogleSignInError) throw error;
    const outcome = classifyNativeGoogleFailure(error);
    if (outcome === "cancel") return "cancel";
    if (outcome === "busy") throw new Error(GOOGLE_BUSY_MESSAGE);
    if (outcome === "fallback") return "fallback";
    throw googleError(error);
  }
}

/**
 * Clears the Play Services account. Safe on web, iOS, Expo Go, and when the
 * native module or Play Services is missing — those cases return without throwing.
 */
export async function signOutGoogleNative(): Promise<void> {
  if (!nativeGoogleReady()) return;
  try {
    const googleSignIn = await import("@react-native-google-signin/google-signin");
    googleSignIn.GoogleSignin.configure({
      webClientId: googleWebClientId(),
      scopes: ["email", "profile"],
      offlineAccess: false,
    });
    await clearNativeGoogleSession(() => googleSignIn.GoogleSignin.signOut());
  } catch {
    // A missing native module must not block app sign-out.
  }
}

async function openAndroidBrowser(startUrl: string): Promise<void> {
  let browserPackage: string | undefined;
  try {
    const browsers = await WebBrowser.getCustomTabsSupportingBrowsersAsync();
    browserPackage = preferredAndroidBrowserPackage(browsers);
  } catch {
    browserPackage = undefined;
  }

  if (!browserPackage) {
    await WebBrowser.openBrowserAsync(startUrl);
    return;
  }

  try {
    await WebBrowser.openBrowserAsync(startUrl, { browserPackage });
  } catch {
    await WebBrowser.openBrowserAsync(startUrl);
  }
}

/**
 * Android's expo-web-browser polyfill resolves as soon as the activity is
 * active again, and that result beats the deep link. Listen for the redirect
 * ourselves. A brief background flicker while the tab opens is ignored, and
 * going back to the browser cancels the "user dismissed" timer.
 */
async function openGoogleBrowser(startUrl: string, redirectTo: string): Promise<BrowserResult> {
  if (Platform.OS !== "android") {
    const result = await WebBrowser.openAuthSessionAsync(startUrl, redirectTo);
    if (result.type === "success") return { type: "success", url: result.url };
    if (result.type === "cancel") return { type: "cancel" };
    return { type: "dismiss" };
  }

  return await new Promise<BrowserResult>((resolve) => {
    let phase: AndroidBrowserPhase = initialAndroidBrowserPhase();
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let urlSub: { remove: () => void } | null = null;
    let appSub: { remove: () => void } | null = null;

    const clearGrace = () => {
      if (!graceTimer) return;
      clearTimeout(graceTimer);
      graceTimer = null;
    };

    const settle = (result: BrowserResult) => {
      if (settled) return;
      settled = true;
      clearGrace();
      urlSub?.remove();
      appSub?.remove();
      resolve(result);
    };

    const applyEffect = (effect: AndroidBrowserEffect) => {
      if (effect.type === "arm-grace") {
        clearGrace();
        graceTimer = setTimeout(() => {
          dispatch({ type: "grace-elapsed" });
        }, ANDROID_BROWSER_RETURN_GRACE_MS);
        return;
      }
      if (effect.type === "clear-grace") {
        clearGrace();
        return;
      }
      if (effect.type === "success") {
        settle({ type: "success", url: effect.url });
        return;
      }
      if (effect.type === "cancel") {
        settle({ type: "cancel" });
        return;
      }
      settle({ type: "dismiss" });
    };

    const dispatch = (event: AndroidBrowserEvent) => {
      if (settled) return;
      const next = reduceAndroidBrowser(phase, event, redirectTo);
      phase = next.phase;
      for (const effect of next.effects) applyEffect(effect);
    };

    urlSub = Linking.addEventListener("url", (event) => {
      dispatch({ type: "url", url: event.url });
    });
    appSub = AppState.addEventListener("change", (state) => {
      dispatch({ type: "app-state", state, now: Date.now() });
    });

    void openAndroidBrowser(startUrl).catch(() => {
      dispatch({ type: "open-failed" });
    });
  }).finally(() => {
    try {
      WebBrowser.dismissBrowser();
    } catch {
      // The custom tab is already closed.
    }
  });
}

async function signInWithGoogleBrowser(supabase: SupabaseClient): Promise<void> {
  const redirectTo = GOOGLE_REDIRECT_URL;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      scopes: "email profile openid",
      queryParams: { prompt: "select_account" },
    },
  });

  if (error) throw googleError(error);
  if (!data.url) throw new Error("לא התקבלה כתובת התחברות מ-Google");

  const result = await openGoogleBrowser(data.url, redirectTo);
  if (result.type === "cancel") throw new Error(GOOGLE_CANCELLED_MESSAGE);
  if (result.type !== "success") throw new Error(GOOGLE_FAILED_MESSAGE);

  const { params, errorCode } = QueryParams.getQueryParams(result.url);
  if (errorCode) throw googleError(errorCode);
  if (params.code) {
    const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
    if (exchangeError) throw googleError(exchangeError);
    return;
  }

  throw new Error("חסר קוד אימות מהתחברות Google");
}

/** Sign in with Google. Android prefers the Play Services account chooser. */
export async function signInWithGoogle(supabase: SupabaseClient): Promise<void> {
  if (nativeGoogleReady()) {
    const native = await signInWithNativeGoogle(supabase);
    if (native === "ok") return;
    if (native === "cancel") throw new Error(GOOGLE_CANCELLED_MESSAGE);
  }

  await signInWithGoogleBrowser(supabase);
}

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ANDROID_BROWSER_FLICKER_MS,
  ANDROID_BROWSER_RETURN_GRACE_MS,
  ANDROID_CHROME_PACKAGE,
  GOOGLE_DEVELOPER_ERROR,
  GOOGLE_NETWORK_ERROR,
  GOOGLE_SIGN_IN_CANCELLED,
  classifyNativeGoogleFailure,
  initialAndroidBrowserPhase,
  isGoogleAuthCallback,
  looksLikeGoogleWebClientId,
  preferredAndroidBrowserPackage,
  reduceAndroidBrowser,
  requestNativeGoogleSignIn,
  shouldUseNativeGoogleSignIn,
  type AndroidBrowserPhase,
} from "./google-auth-flow.ts";

const REDIRECT = "mindtasker://auth-callback";

function run(
  events: Parameters<typeof reduceAndroidBrowser>[1][],
  start: AndroidBrowserPhase = initialAndroidBrowserPhase(),
) {
  const effects = [];
  let phase = start;
  for (const event of events) {
    const next = reduceAndroidBrowser(phase, event, REDIRECT);
    phase = next.phase;
    effects.push(...next.effects);
  }
  return { phase, effects };
}

describe("native Google sign-in gate", () => {
  const webClientId = "1234567890-abcdef.apps.googleusercontent.com";

  it("accepts a real web client id and rejects placeholders", () => {
    assert.equal(looksLikeGoogleWebClientId(webClientId), true);
    assert.equal(looksLikeGoogleWebClientId("  " + webClientId + " "), true);
    assert.equal(looksLikeGoogleWebClientId(""), false);
    assert.equal(looksLikeGoogleWebClientId("your-client.apps.googleusercontent.com"), false);
    assert.equal(looksLikeGoogleWebClientId("not-a-client"), false);
    assert.equal(looksLikeGoogleWebClientId(webClientId + " extra"), false);
  });

  it("uses the account chooser only on Android builds that are not Expo Go", () => {
    assert.equal(
      shouldUseNativeGoogleSignIn({
        platform: "android",
        webClientId,
        executionEnvironment: "bare",
      }),
      true,
    );
    assert.equal(
      shouldUseNativeGoogleSignIn({
        platform: "android",
        webClientId,
        executionEnvironment: "standalone",
      }),
      true,
    );
    assert.equal(
      shouldUseNativeGoogleSignIn({
        platform: "android",
        webClientId,
        executionEnvironment: "storeClient",
      }),
      false,
    );
    assert.equal(
      shouldUseNativeGoogleSignIn({
        platform: "ios",
        webClientId,
        executionEnvironment: "bare",
      }),
      false,
    );
    assert.equal(
      shouldUseNativeGoogleSignIn({
        platform: "android",
        webClientId: "",
        executionEnvironment: "bare",
      }),
      false,
    );
  });
});

describe("native error classification", () => {
  it("treats a closed chooser as cancel and a missing Play Services setup as fallback", () => {
    assert.equal(classifyNativeGoogleFailure({ code: GOOGLE_SIGN_IN_CANCELLED }), "cancel");
    assert.equal(classifyNativeGoogleFailure({ code: "SIGN_IN_CANCELLED" }), "cancel");
    assert.equal(classifyNativeGoogleFailure({ code: GOOGLE_DEVELOPER_ERROR }), "fallback");
    assert.equal(
      classifyNativeGoogleFailure({
        code: "10",
        message: "DEVELOPER_ERROR: Follow troubleshooting instructions",
      }),
      "fallback",
    );
    assert.equal(
      classifyNativeGoogleFailure({ code: "PLAY_SERVICES_NOT_AVAILABLE" }),
      "fallback",
    );
    assert.equal(
      classifyNativeGoogleFailure({ message: "RNGoogleSignin could not be found" }),
      "fallback",
    );
    assert.equal(classifyNativeGoogleFailure({ code: "ASYNC_OP_IN_PROGRESS" }), "busy");
    assert.equal(classifyNativeGoogleFailure({ code: GOOGLE_NETWORK_ERROR }), "fail");
    assert.equal(classifyNativeGoogleFailure({ message: "nonce mismatch" }), "fail");
  });
});

describe("native Google account chooser", () => {
  const webClientId = "1234567890-abcdef.apps.googleusercontent.com";

  function client(signOut: () => Promise<unknown>) {
    const calls: string[] = [];
    return {
      calls,
      google: {
        configure() {
          calls.push("configure");
        },
        signOut() {
          calls.push("signOut");
          return signOut();
        },
        hasPlayServices() {
          calls.push("hasPlayServices");
          return Promise.resolve(true);
        },
        signIn() {
          calls.push("signIn");
          return Promise.resolve({ type: "success", data: { idToken: "token-1" } });
        },
      },
    };
  }

  it("calls signOut after configure and before signIn", async () => {
    let releaseSignOut: () => void = () => {};
    const signOutGate = new Promise<void>((resolve) => {
      releaseSignOut = resolve;
    });
    const { calls, google } = client(
      () =>
        new Promise((resolve) => {
          signOutGate.then(() => resolve(undefined));
        }),
    );

    const pending = requestNativeGoogleSignIn(google, webClientId);
    await Promise.resolve();
    assert.deepEqual(calls, ["configure", "signOut"]);
    releaseSignOut();
    const response = await pending;
    assert.deepEqual(calls, ["configure", "signOut", "hasPlayServices", "signIn"]);
    assert.equal(response.data.idToken, "token-1");
  });

  it("still opens the chooser when signOut rejects or throws", async () => {
    const rejected = client(() => Promise.reject(new Error("no cached account")));
    const rejectedResponse = await requestNativeGoogleSignIn(rejected.google, webClientId);
    assert.deepEqual(rejected.calls, ["configure", "signOut", "hasPlayServices", "signIn"]);
    assert.equal(rejectedResponse.data.idToken, "token-1");

    const thrown = client(() => {
      throw new Error("Play Services missing");
    });
    const thrownResponse = await requestNativeGoogleSignIn(thrown.google, webClientId);
    assert.deepEqual(thrown.calls, ["configure", "signOut", "hasPlayServices", "signIn"]);
    assert.equal(thrownResponse.data.idToken, "token-1");
  });
});

describe("Chrome custom tab selection", () => {
  it("prefers Chrome when it is installed and otherwise leaves the default browser", () => {
    assert.equal(
      preferredAndroidBrowserPackage({
        browserPackages: ["com.sec.android.app.sbrowser", ANDROID_CHROME_PACKAGE],
        servicePackages: ["com.sec.android.app.sbrowser"],
      }),
      ANDROID_CHROME_PACKAGE,
    );
    assert.equal(
      preferredAndroidBrowserPackage({
        browserPackages: ["com.sec.android.app.sbrowser"],
        servicePackages: [ANDROID_CHROME_PACKAGE],
      }),
      ANDROID_CHROME_PACKAGE,
    );
    assert.equal(
      preferredAndroidBrowserPackage({
        browserPackages: ["com.sec.android.app.sbrowser"],
        servicePackages: [],
      }),
      undefined,
    );
    assert.equal(preferredAndroidBrowserPackage(null), undefined);
  });
});

describe("auth callback urls", () => {
  it("accepts the redirect with a code and rejects other mindtasker links", () => {
    assert.equal(isGoogleAuthCallback(`${REDIRECT}?code=abc`, REDIRECT), true);
    assert.equal(isGoogleAuthCallback(`${REDIRECT}#access_token=abc`, REDIRECT), true);
    assert.equal(isGoogleAuthCallback(`${REDIRECT}/`, REDIRECT), true);
    assert.equal(isGoogleAuthCallback(REDIRECT, REDIRECT), true);
    assert.equal(isGoogleAuthCallback("mindtasker://auth-callback-evil?code=abc", REDIRECT), false);
    assert.equal(isGoogleAuthCallback("mindtasker://boards/1", REDIRECT), false);
    assert.equal(isGoogleAuthCallback("", REDIRECT), false);
  });
});

describe("Android browser return", () => {
  it("does not cancel a short flicker while the tab is opening", () => {
    const { phase, effects } = run([
      { type: "app-state", state: "background", now: 1_000 },
      { type: "app-state", state: "active", now: 1_000 + ANDROID_BROWSER_FLICKER_MS - 1 },
    ]);
    assert.equal(phase.kind, "idle");
    assert.deepEqual(effects, []);
  });

  it("accepts a callback that arrives after the app is active again", () => {
    const { phase, effects } = run([
      { type: "app-state", state: "background", now: 0 },
      { type: "app-state", state: "active", now: 2_000 },
      { type: "url", url: `${REDIRECT}?code=from-google` },
    ]);
    assert.equal(phase.kind, "done");
    assert.deepEqual(effects, [
      { type: "arm-grace" },
      { type: "clear-grace" },
      { type: "success", url: `${REDIRECT}?code=from-google` },
    ]);
    assert.ok(ANDROID_BROWSER_RETURN_GRACE_MS > 800);
  });

  it("accepts a callback that arrives before the app is active", () => {
    const { effects } = run([
      { type: "app-state", state: "inactive", now: 0 },
      { type: "url", url: `${REDIRECT}?code=early` },
      { type: "grace-elapsed" },
    ]);
    assert.deepEqual(
      effects.filter((effect) => effect.type === "success" || effect.type === "cancel"),
      [{ type: "success", url: `${REDIRECT}?code=early` }],
    );
  });

  it("does not cancel while the user is still in the browser", () => {
    const { phase, effects } = run([
      { type: "app-state", state: "background", now: 0 },
      { type: "app-state", state: "active", now: 1_000 },
      { type: "app-state", state: "background", now: 1_200 },
      { type: "grace-elapsed" },
    ]);
    assert.equal(phase.kind, "away");
    assert.deepEqual(effects, [{ type: "arm-grace" }, { type: "clear-grace" }]);
  });

  it("cancels only after a real return and the grace with no callback", () => {
    const { phase, effects } = run([
      { type: "app-state", state: "background", now: 0 },
      { type: "app-state", state: "active", now: 3_000 },
      { type: "grace-elapsed" },
    ]);
    assert.equal(phase.kind, "done");
    assert.deepEqual(effects, [{ type: "arm-grace" }, { type: "cancel" }]);
  });

  it("ignores unrelated links and a stale grace after success", () => {
    const started = run([
      { type: "app-state", state: "background", now: 0 },
      { type: "url", url: "mindtasker://boards/1" },
    ]);
    assert.equal(started.phase.kind, "away");
    const finished = run(
      [{ type: "url", url: `${REDIRECT}?code=ok` }, { type: "grace-elapsed" }],
      started.phase,
    );
    assert.equal(finished.phase.kind, "done");
    assert.equal(finished.effects.some((effect) => effect.type === "cancel"), false);
    assert.equal(finished.effects.some((effect) => effect.type === "success"), true);
  });

  it("reports a browser that failed to open as dismiss", () => {
    const { effects } = run([{ type: "open-failed" }]);
    assert.deepEqual(effects, [{ type: "dismiss" }]);
  });
});

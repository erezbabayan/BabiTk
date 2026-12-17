import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  pairAndPollPhone,
  probeGreenInstance,
  restartGreenInstance,
  shouldFetchQr,
} from "../../../supabase/functions/_shared/green-api-connect-mode.ts";

const here = dirname(fileURLToPath(import.meta.url));
const target = {
  apiUrl: "https://api.greenapi.com",
  instanceId: "710722684257",
  apiToken: "token-secret",
};

function mockGreen(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    const method = url.match(/waInstance[^/]+\/([^/]+)\//)?.[1] ?? "unknown";
    calls.push(method);
    assert.equal(url.includes("token-secret"), true);
    const body = routes[method] ?? { type: "error", message: "unexpected" };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fetchImpl };
}

describe("green connect qr policy", () => {
  it("never fetches qr while issuing a phone pairing code", async () => {
    const { calls, fetchImpl } = mockGreen({
      getAuthorizationCode: { status: true, code: "K329H62M" },
      getStateInstance: { stateInstance: "notAuthorized" },
      qr: { type: "qrCode", message: "SHOULD_NOT_FETCH" },
    });
    const result = await pairAndPollPhone({
      ...target,
      phone: "0526448067",
      fetchImpl,
    });
    assert.equal(result.code, "K329H62M");
    assert.equal(result.pairingPhone, "+972526448067");
    assert.deepEqual(calls, ["getAuthorizationCode", "getStateInstance"]);
    assert.equal(calls.includes("qr"), false);
    assert.equal(result.probe.qrBase64, null);
    assert.equal(result.probe.authorized, false);
    assert.equal(result.probe.stateInstance, "notAuthorized");
  });

  it("status polling in phone mode checks state only", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "notAuthorized" },
      qr: { type: "qrCode", message: "SHOULD_NOT_FETCH" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "status",
      includeQr: false,
      mode: "phone",
      fetchImpl,
    });
    assert.deepEqual(calls, ["getStateInstance"]);
    assert.equal(result.qrBase64, null);
    assert.equal(result.stateLabel, "לא מחובר");
    assert.equal(result.needsRestart, false);
    assert.match(result.hint, /מספר טלפון/);
  });

  it("qr mode returns a code for notAuthorized", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "notAuthorized" },
      qr: { type: "qrCode", message: "AABB" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "status",
      includeQr: true,
      mode: "qr",
      fetchImpl,
    });
    assert.deepEqual(calls, ["getStateInstance", "qr"]);
    assert.equal(result.authorized, false);
    assert.equal(result.qrBase64, "AABB");
    assert.equal(result.qrType, "qrCode");
    assert.equal(result.needsRestart, false);
    assert.equal(result.stateLabel, "לא מחובר");
  });

  it("does not fetch qr while the instance is starting", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "starting" },
      qr: { type: "qrCode", message: "SHOULD_NOT_FETCH" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "status",
      includeQr: true,
      mode: "qr",
      fetchImpl,
    });
    assert.deepEqual(calls, ["getStateInstance"]);
    assert.equal(result.authorized, false);
    assert.equal(result.qrBase64, null);
    assert.equal(result.needsRestart, true);
    assert.match(result.hint, /אתחל חיבור/);
    assert.equal(result.stateLabel, "החיבור עולה");
  });

  it("surfaces a stale-auth qr error without pretending the code arrived", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "notAuthorized" },
      qr: { type: "error", message: "Instance has auth. You need to make log out" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "status",
      mode: "qr",
      includeQr: true,
      fetchImpl,
    });
    assert.deepEqual(calls, ["getStateInstance", "qr"]);
    assert.equal(result.authorized, false);
    assert.equal(result.qrBase64, null);
    assert.equal(result.qrType, "error");
    assert.equal(result.needsRestart, true);
    assert.match(result.hint, /נתוני התחברות ישנים/);
  });

  it("treats alreadyLogged like a failed qr", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "notAuthorized" },
      qr: { type: "alreadyLogged", message: "instance account already authorized" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "configureWebhook",
      includeQr: true,
      mode: "qr",
      fetchImpl,
    });
    assert.equal(calls.includes("qr"), true);
    assert.equal(result.qrBase64, null);
    assert.equal(result.needsRestart, true);
    assert.equal(result.authorized, false);
  });

  it("does not fetch qr for an authorized instance", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "authorized" },
      qr: { type: "qrCode", message: "SHOULD_NOT_FETCH" },
    });
    const result = await probeGreenInstance({
      ...target,
      action: "status",
      includeQr: true,
      mode: "qr",
      fetchImpl,
    });
    assert.deepEqual(calls, ["getStateInstance"]);
    assert.equal(result.authorized, true);
    assert.equal(result.stateLabel, "מחובר");
    assert.equal(result.needsRestart, false);
  });

  it("reboot of an unauthorized instance logs out and reboots without qr", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "notAuthorized" },
      logout: { isLogout: true },
      reboot: { isReboot: true },
      qr: { type: "qrCode", message: "SHOULD_NOT_FETCH" },
    });
    const result = await restartGreenInstance({ ...target, fetchImpl });
    assert.equal(result.restarted, true);
    assert.deepEqual(calls, ["getStateInstance", "logout", "reboot"]);
    assert.match(result.hint, /אותחל/);
  });

  it("does not reboot a live authorized session", async () => {
    const { calls, fetchImpl } = mockGreen({
      getStateInstance: { stateInstance: "authorized" },
      logout: { isLogout: true },
      reboot: { isReboot: true },
    });
    const result = await restartGreenInstance({ ...target, fetchImpl });
    assert.equal(result.restarted, false);
    assert.equal(result.authorized, true);
    assert.deepEqual(calls, ["getStateInstance"]);
    assert.match(result.hint, /לא אתחלנו/);
  });

  it("decides qr from action and mode before any request", () => {
    assert.equal(
      shouldFetchQr({ action: "pairingCode", includeQr: true, mode: "qr", stateInstance: "notAuthorized" }),
      false,
    );
    assert.equal(
      shouldFetchQr({ action: "status", includeQr: false, mode: "phone", stateInstance: "notAuthorized" }),
      false,
    );
    assert.equal(
      shouldFetchQr({ action: "status", includeQr: true, mode: "qr", stateInstance: "starting" }),
      false,
    );
    assert.equal(
      shouldFetchQr({ action: "status", includeQr: true, mode: "qr", stateInstance: "notAuthorized" }),
      true,
    );
    assert.equal(
      shouldFetchQr({ action: "status", stateInstance: "notAuthorized" }),
      true,
    );
  });
});

describe("whatsapp-green-connect wiring", () => {
  it("pairing and phone polls go through the helper that skips qr", () => {
    const src = readFileSync(
      join(here, "../../../supabase/functions/whatsapp-green-connect/index.ts"),
      "utf8",
    );
    assert.match(src, /pairAndPollPhone\(/);
    assert.match(src, /includeQr: false/);
    assert.match(src, /action: "pairingCode"/);
    assert.equal(src.includes('"qr"'), false);
    assert.equal(src.includes("requestPairingCode"), false);
  });
});

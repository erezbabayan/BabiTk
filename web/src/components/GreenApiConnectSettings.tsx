import { FormEvent, useEffect, useRef, useState } from "react";

import {
  clearWhatsAppGateway,
  invokeGreenConnect,
  loadWhatsAppGateway,
  saveWhatsAppGateway,
  type GreenConnectAction,
  type GreenConnectStatus,
  type WhatsAppGatewayRow,
} from "../lib/whatsapp-gateway";
import {
  formatPairingCode,
  greenConnectQuery,
  preferPhonePairingOnThisDevice,
  qrPanelMessage,
  WHATSAPP_PAIRING_HINT,
  WHATSAPP_SCAN_HINT,
} from "../lib/whatsapp-pairing";
import { WhatsAppWebhookDeployBanner } from "./WhatsAppWebhookDeployBanner";

const GREEN_CONSOLE = "https://console.green-api.com/";

type ConnectMethod = "qr" | "phone";

interface GreenApiConnectSettingsProps {
  onLinked?: () => void;
}

export function GreenApiConnectSettings({ onLinked }: GreenApiConnectSettingsProps) {
  const [gateway, setGateway] = useState<WhatsAppGatewayRow | null>(null);
  const [status, setStatus] = useState<GreenConnectStatus | null>(null);
  const [instanceId, setInstanceId] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [showKeys, setShowKeys] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [method, setMethod] = useState<ConnectMethod>(() =>
    preferPhonePairingOnThisDevice() ? "phone" : "qr",
  );
  const [phone, setPhone] = useState("");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const methodRef = useRef(method);
  const pairingRef = useRef(pairingCode);
  methodRef.current = method;
  pairingRef.current = pairingCode;
  const refreshRef = useRef<
    (action?: GreenConnectAction, extra?: { phone?: string; includeQr?: boolean; mode?: "qr" | "phone" }) => Promise<GreenConnectStatus | null>
  >(async () => null);

  async function refreshStatus(
    action: GreenConnectAction = "status",
    extra?: { phone?: string; includeQr?: boolean; mode?: "qr" | "phone" },
  ): Promise<GreenConnectStatus | null> {
    const query =
      action === "pairingCode"
        ? { includeQr: false as const, mode: "phone" as const, phone: extra?.phone }
        : action === "reboot" || action === "sendWelcome"
          ? { includeQr: false as const, mode: "phone" as const }
          : extra?.mode || typeof extra?.includeQr === "boolean"
            ? extra
            : greenConnectQuery(methodRef.current, pairingRef.current);
    const next = await invokeGreenConnect(action, {
      includeQr: query?.includeQr,
      mode: query?.mode,
      ...(extra?.phone ? { phone: extra.phone } : {}),
    });
    setStatus(next);
    if (next.instanceId) setInstanceId(next.instanceId);
    if (next.configured) setShowKeys(false);
    if (next.pairingCode) setPairingCode(next.pairingCode);
    if (next.authorized) {
      setPairingCode(null);
      onLinked?.();
    }
    return next;
  }
  refreshRef.current = refreshStatus;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const row = await loadWhatsAppGateway();
        if (cancelled) return;
        setGateway(row);
        if (row) setInstanceId(row.instance_id);
        let next = await refreshStatus(row ? "configureWebhook" : "status");
        if (cancelled) return;
        if (!row && next?.canAutoProvision && !next.configured) {
          next = await refreshStatus("ensureInstance");
          if (cancelled) return;
        }
        if (!row && !next?.configured && !next?.canAutoProvision) {
          setShowKeys(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "טעינת חיבור הוואטסאפ נכשלה");
          setShowKeys(false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!status?.configured) return;
    const waiting = !status.authorized;
    const timer = window.setInterval(() => {
      const query = waiting
        ? greenConnectQuery(methodRef.current, pairingRef.current)
        : { includeQr: false as const, mode: "phone" as const };
      void refreshRef.current("status", query).catch(() => undefined);
    }, waiting ? 4000 : 10000);
    return () => window.clearInterval(timer);
  }, [status?.configured, status?.authorized]);

  async function handleSaveKeys(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const row = await saveWhatsAppGateway({ instanceId, apiToken });
      setGateway(row);
      setApiToken("");
      const next = await refreshStatus("configureWebhook");
      setMessage(
        next?.authorized
          ? "הוואטסאפ מחובר וה-webhook הוגדר."
          : method === "phone"
            ? "הזינו מספר וואטסאפ לקבלת קוד חיבור."
            : WHATSAPP_SCAN_HINT,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "שמירת החיבור נכשלה");
      try {
        await refreshStatus("status");
      } catch {
        // keep save error
      }
    } finally {
      setSaving(false);
    }
  }

  async function handlePairing(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const next = await refreshStatus("pairingCode", { phone });
      if (next?.pairingCode) {
        setPairingCode(next.pairingCode);
        setMessage(
          next.needsRestart
            ? next.hint
            : "הזינו את הקוד בוואטסאפ. אחרי החיבור תתקבל הודעת אישור.",
        );
      } else if (next?.authorized) {
        setMessage("הוואטסאפ כבר מחובר.");
      } else {
        setError(next?.hint || "לא הצלחנו להפיק קוד. נסו סריקת QR במחשב.");
        if (!next?.configured) setShowKeys(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "בקשת קוד החיבור נכשלה");
    } finally {
      setSaving(false);
    }
  }

  async function handleReboot() {
    setSaving(true);
    setError(null);
    setMessage(null);
    setPairingCode(null);
    try {
      const next = await refreshStatus("reboot");
      setMessage(next?.hint || "החיבור אותחל. המתינו שיעלה ואז נסו שוב.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "אתחול החיבור נכשל");
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await clearWhatsAppGateway();
      setGateway(null);
      setStatus(null);
      setInstanceId("");
      setApiToken("");
      setPairingCode(null);
      setShowKeys(false);
      setMessage("חיבור הוואטסאפ נותק.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "ניתוק נכשל");
    } finally {
      setSaving(false);
    }
  }

  async function handleResendWelcome() {
    setSaving(true);
    setError(null);
    try {
      const next = await refreshStatus("sendWelcome");
      setMessage(next?.welcomeSent ? "נשלחה הודעת אישור לוואטסאפ." : next?.hint ?? "החיבור פעיל.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "שליחת ההודעה נכשלה");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-slate-500">טוען חיבור וואטסאפ...</p>;
  }

  const waiting = Boolean(status?.configured && !status.authorized);
  const connected = Boolean(status?.authorized);
  const needsKeys = !gateway && !status?.configured && !status?.canAutoProvision;

  return (
    <div className="space-y-4" dir="rtl">
      <WhatsAppWebhookDeployBanner />
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <p className="font-medium text-slate-900">חיבור וואטסאפ</p>
        <p className="mt-2 text-xs leading-5 text-slate-600">
          במחשב סורקים QR. בטלפון מזינים מספר ומקבלים קוד — בלי סריקה. אחרי החיבור תישלח הודעת אישור לוואטסאפ.
        </p>
      </div>

      {connected ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
          <p className="font-medium">הוואטסאפ מחובר</p>
          {status?.stateLabel ? <p className="mt-1 text-xs">מצב החיבור: {status.stateLabel}</p> : null}
          <p className="mt-1 text-xs">{status?.hint}</p>
          {status?.linkedPhone ? (
            <p className="mt-1 text-xs" dir="ltr">
              {status.linkedPhone}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className="text-xs font-medium underline"
              onClick={() => void handleResendWelcome()}
              disabled={saving}
            >
              שלח שוב הודעת אישור
            </button>
            <button
              type="button"
              className="text-xs font-medium underline"
              onClick={() => void handleDisconnect()}
              disabled={saving}
            >
              נתק
            </button>
          </div>
        </div>
      ) : null}

      {waiting || !connected ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          {status?.configured ? (
            <p className="mb-2 font-medium">הוואטסאפ לא מחובר</p>
          ) : null}
          {status?.stateLabel ? (
            <p className="mb-2 text-xs">מצב החיבור: {status.stateLabel}</p>
          ) : null}
          {status?.needsRestart ? (
            <button
              type="button"
              className="mb-3 text-xs font-medium underline"
              onClick={() => void handleReboot()}
              disabled={saving}
            >
              {saving ? "מאתחל…" : "אתחל חיבור"}
            </button>
          ) : null}
          <div className="flex gap-2">
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                method === "qr" ? "bg-amber-900 text-white" : "bg-white text-amber-900"
              }`}
              onClick={() => {
                setPairingCode(null);
                setMethod("qr");
                void refreshRef.current("status", { includeQr: true, mode: "qr" }).catch(() => undefined);
              }}
            >
              סריקת QR
            </button>
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                method === "phone" ? "bg-amber-900 text-white" : "bg-white text-amber-900"
              }`}
              onClick={() => setMethod("phone")}
            >
              בלי סריקה — קוד בטלפון
            </button>
          </div>

          {method === "qr" ? (
            <div className="mt-3">
              <p className="font-medium">סרקו עם הוואטסאפ בטלפון</p>
              <p className="mt-1 text-xs">{WHATSAPP_SCAN_HINT}</p>
              {status?.qrBase64 ? (
                <img
                  alt="QR לחיבור וואטסאפ"
                  className="mx-auto mt-3 h-52 w-52 rounded-lg bg-white p-2"
                  src={`data:image/png;base64,${status.qrBase64}`}
                />
              ) : (
                <p className="mt-3 text-xs">{qrPanelMessage(status)}</p>
              )}
              {status?.qrPageUrl && !status.needsRestart ? (
                <a
                  className="mt-2 inline-block text-xs underline"
                  href={status.qrPageUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  אם ה-QR לא מופיע — פתחו בדף נפרד
                </a>
              ) : null}
            </div>
          ) : (
            <div className="mt-3">
              <p className="font-medium">חברו עם מספר טלפון</p>
              <p className="mt-1 text-xs">{WHATSAPP_PAIRING_HINT}</p>
              <form onSubmit={(event) => void handlePairing(event)} className="mt-3 space-y-3">
                <label className="block text-xs font-medium">
                  מספר הוואטסאפ
                  <input
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="0501234567"
                    className="mt-1 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm text-slate-900"
                    dir="ltr"
                    required
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving || !phone.trim()}
                  className="w-full rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? "מכין קוד…" : pairingCode ? "חדש קוד" : "שלח קוד חיבור"}
                </button>
              </form>
              {pairingCode ? (
                <div className="mt-4 rounded-xl border border-emerald-300 bg-white p-4 text-center">
                  <p className="text-xs text-slate-600">הקוד להזנה בוואטסאפ</p>
                  <p className="mt-2 font-mono text-3xl font-bold tracking-widest text-emerald-800" dir="ltr">
                    {formatPairingCode(pairingCode)}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">
                    וואטסאפ → הגדרות → מכשירים מקושרים → קישור מכשיר → קישור עם מספר טלפון
                  </p>
                </div>
              ) : null}
            </div>
          )}

          {status?.configured ? (
            <button
              type="button"
              className="mt-3 text-xs font-medium underline"
              onClick={() => void handleDisconnect()}
              disabled={saving}
            >
              נתק
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {message ? <p className="text-sm text-emerald-700">{message}</p> : null}

      {needsKeys || showKeys ? (
        <details className="rounded-xl border border-slate-200 p-4">
          <summary className="cursor-pointer text-xs text-slate-500">
            הגדרה טכנית מוסתרת
          </summary>
          <form onSubmit={(event) => void handleSaveKeys(event)} className="mt-3 space-y-3">
          <p className="text-xs leading-5 text-slate-600">
            פעם אחת: צרו instance חינמי ב-
            <a className="underline" href={GREEN_CONSOLE} target="_blank" rel="noreferrer">
              GREEN-API
            </a>
            , הדביקו את המפתחות, ואז סרקו או הזינו מספר.
          </p>
          <label className="block text-xs font-medium text-slate-600">
            Instance ID
            <input
              value={instanceId}
              onChange={(event) => setInstanceId(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              dir="ltr"
              inputMode="numeric"
              required
            />
          </label>
          <label className="block text-xs font-medium text-slate-600">
            API Token
            <input
              type="password"
              value={apiToken}
              onChange={(event) => setApiToken(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              dir="ltr"
              required
              autoComplete="off"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? "שומר…" : "שמור והמשך לחיבור"}
          </button>
          </form>
        </details>
      ) : (
        <button
          type="button"
          className="text-xs text-slate-500 underline"
          onClick={() => setShowKeys((open) => !open)}
        >
          הגדרה טכנית מוסתרת
        </button>
      )}
    </div>
  );
}

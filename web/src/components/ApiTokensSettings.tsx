import { useEffect, useRef, useState } from "react";

import {
  createPersonalAccessToken,
  listPersonalAccessTokens,
  revokePersonalAccessToken,
  type PersonalAccessTokenItem,
} from "../lib/personal-access-tokens-client";

const EXPIRY_OPTIONS: { label: string; value: string }[] = [
  { label: "ללא תפוגה", value: "" },
  { label: "30 ימים", value: "30" },
  { label: "90 ימים", value: "90" },
  { label: "365 ימים", value: "365" },
];

function formatHebrewDateTime(iso: string | null): string {
  if (!iso) return "טרם נעשה שימוש";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("he-IL", {
    timeZone: "Asia/Jerusalem",
    dateStyle: "short",
    timeStyle: "short",
  });
}

function hebrewPatError(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  if (code === "unauthorized") return "יש להתחבר מחדש לחשבון.";
  if (code === "invalid_name") return "יש להזין שם טוקן באורך 1 עד 80 תווים.";
  if (code === "token_limit_reached") return "הגעתם למספר המרבי של טוקנים פעילים. בטלו טוקן ישן כדי ליצור חדש.";
  return "הפעולה נכשלה. נסו שוב.";
}

function tokenStatus(item: PersonalAccessTokenItem): { label: string; tone: string; active: boolean } {
  if (item.revoked_at) {
    return { label: "בוטל", tone: "bg-slate-100 text-slate-600 border-slate-200", active: false };
  }
  if (item.expires_at && Date.parse(item.expires_at) <= Date.now()) {
    return { label: "פג תוקף", tone: "bg-amber-50 text-amber-800 border-amber-200", active: false };
  }
  return { label: "פעיל", tone: "bg-emerald-50 text-emerald-800 border-emerald-200", active: true };
}

export function ApiTokensSettings() {
  const [tokens, setTokens] = useState<PersonalAccessTokenItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [expiryDays, setExpiryDays] = useState("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function refreshTokens() {
    setLoading(true);
    setError(null);
    try {
      const list = await listPersonalAccessTokens();
      setTokens(list);
    } catch (err) {
      setError(hebrewPatError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshTokens();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("יש להזין שם מזהה לטוקן.");
      return;
    }
    busyRef.current = true;
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const days = expiryDays ? Number(expiryDays) : null;
      const result = await createPersonalAccessToken({
        name: trimmed,
        expiresInDays: days,
      });
      setCreatedToken(result.token);
      setTokens((prev) => [result.metadata, ...prev]);
      setName("");
      setExpiryDays("");
    } catch (err) {
      setError(hebrewPatError(err));
    } finally {
      setCreating(false);
      busyRef.current = false;
    }
  }

  async function handleRevoke(tokenId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setRevokingId(tokenId);
    setError(null);
    try {
      await revokePersonalAccessToken(tokenId);
      const nowIso = new Date().toISOString();
      setTokens((prev) =>
        prev.map((item) => (item.id === tokenId ? { ...item, revoked_at: nowIso } : item)),
      );
    } catch (err) {
      setError(hebrewPatError(err));
    } finally {
      setRevokingId(null);
      busyRef.current = false;
    }
  }

  async function handleCopy() {
    if (!createdToken) return;
    try {
      await navigator.clipboard.writeText(createdToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError("לא הצלחנו להעתיק אוטומטית — סמנו והעתיקו ידנית.");
    }
  }

  return (
    <div className="space-y-4 text-right" dir="rtl">
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
        <p className="font-semibold text-slate-900">גישת API בקריאה בלבד (read:items)</p>
        <p className="mt-1">
          טוקנים אישיים מאפשרים לכלים חיצוניים לקרוא את המשימות וההערות שלך בלבד, בלי יכולת ליצור,
          לערוך, להשלים או למחוק פריטים. רק חתימת hash נשמרת בשרת ואפשר לבטל כל טוקן מיידית.
        </p>
      </div>

      {createdToken ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
          <p className="text-xs font-bold text-amber-950">
            הטוקן נוצר ומוצג פעם אחת בלבד — העתיקו ושמרו אותו במקום מאובטח לפני סגירת המסך.
          </p>
          <div
            dir="ltr"
            className="select-all break-all rounded-lg border border-amber-200 bg-white p-2 font-mono text-xs text-slate-900"
          >
            {createdToken}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-10 flex-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              {copied ? "הועתק!" : "העתק טוקן"}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatedToken(null);
                setCopied(false);
              }}
              className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-amber-900 hover:bg-amber-100"
            >
              סגור תצוגה
            </button>
          </div>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleCreate(e)} className="space-y-2.5 rounded-xl border border-slate-200 p-3">
        <p className="text-xs font-bold text-slate-800">יצירת טוקן חדש</p>
        <div>
          <label htmlFor="pat-name-input" className="mb-1 block text-xs text-slate-600">
            שם מזהה לטוקן
          </label>
          <input
            id="pat-name-input"
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="למשל: סיכום בוקר Muse"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="pat-expiry-select" className="mb-1 block text-xs text-slate-600">
            תוקף (אופציונלי)
          </label>
          <select
            id="pat-expiry-select"
            value={expiryDays}
            onChange={(e) => setExpiryDays(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
          >
            {EXPIRY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          disabled={creating}
          className="min-h-11 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {creating ? "יוצר טוקן..." : "צור טוקן קריאה בלבד"}
        </button>
      </form>

      {error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold text-slate-800">טוקנים קיימים</p>
          <button
            type="button"
            onClick={() => void refreshTokens()}
            disabled={loading}
            className="text-xs text-blue-600 hover:underline disabled:opacity-50"
          >
            רענן
          </button>
        </div>

        {loading ? (
          <p className="py-4 text-center text-xs text-slate-500">טוען טוקנים...</p>
        ) : tokens.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-4 text-center text-xs text-slate-500">
            עדיין לא נוצרו טוקנים אישיים.
          </p>
        ) : (
          <div className="space-y-2">
            {tokens.map((item) => {
              const status = tokenStatus(item);
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.tone}`}>
                      {status.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600">
                    <span>
                      מזהה:{" "}
                      <code dir="ltr" className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800">
                        {item.token_prefix}…
                      </code>
                    </span>
                    <span>הרשאה: {item.scope}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 space-y-0.5">
                    <p>נוצר: {formatHebrewDateTime(item.created_at)}</p>
                    <p>שימוש אחרון: {formatHebrewDateTime(item.last_used_at)}</p>
                    {item.expires_at ? <p>תפוגה: {formatHebrewDateTime(item.expires_at)}</p> : null}
                    {item.revoked_at ? <p>בוטל: {formatHebrewDateTime(item.revoked_at)}</p> : null}
                  </div>
                  {status.active ? (
                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={revokingId === item.id}
                        onClick={() => void handleRevoke(item.id)}
                        className="min-h-9 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {revokingId === item.id ? "מבטל..." : "בטל טוקן מיידית"}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

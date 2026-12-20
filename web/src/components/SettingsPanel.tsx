import { useState } from "react";

import babisnapLogo from "../assets/babisnap-logo.webp";
import { AppDownloadLink } from "./AppDownloadLink";
import { BoardSettingsPanel } from "./BoardSettingsPanel";
import { GoogleCalendarLink } from "./GoogleCalendarLink";
import { NotebookScanSettings } from "./NotebookScanSettings";
import { PhoneLinkSettings } from "./PhoneLinkSettings";
import { PremiumSettings } from "./PremiumSettings";
import { TagSettings } from "./TagSettings";
import { TextCaptureSettings } from "./TextCaptureSettings";
import { TrashSettings } from "./TrashSettings";
import { ErrorBoundary } from "./ErrorBoundary";
import { ApiTokensSettings } from "./ApiTokensSettings";
import { BabiSnapSettings } from "./BabiSnapSettings";
import { UserSettings } from "./UserSettings";
import { VoiceRecordingSettings } from "./VoiceRecordingSettings";
import { NotificationPrefs } from "./NotificationPrefs";
import type { UsageSummary } from "../lib/api";
import { isSupabaseConfigured } from "../lib/supabase";

export type SettingsSection =
  | "menu"
  | "user"
  | "notifications"
  | "whatsapp"
  | "voice"
  | "babisnap"
  | "api_tokens"
  | "notebook"
  | "text"
  | "calendar"
  | "premium"
  | "tags"
  | "trash"
  | "boards"
  | "admin";

interface SettingsPanelProps {
  userId: string;
  summary: UsageSummary | null;
  onOpenPaywall: () => void;
  onClose: () => void;
  onUsageChanged?: () => void;
  onLogout?: () => void;
  /** When true, User / WhatsApp / Calendar use the Supabase cloud account. */
  cloudAccount?: boolean;
  initialSection?: SettingsSection;
}

function hasCloudAccount(cloudAccount: boolean | undefined): boolean {
  return cloudAccount ?? isSupabaseConfigured;
}

export const SETTINGS_MENU_ITEMS: { id: SettingsSection; label: string }[] = [
  { id: "user", label: "👤 משתמש" },
  { id: "notifications", label: "🔔 התראות" },
  { id: "whatsapp", label: "💬 וואטסאפ — חיבור" },
  { id: "voice", label: "🎙 הקלטה קולית" },
  { id: "babisnap", label: "BabiSnap" },
  { id: "api_tokens", label: "🔑 גישת API (קריאה בלבד)" },
  { id: "notebook", label: "📷 סריקת מחברת" },
  { id: "text", label: "✏️ קליטת טקסט" },
  { id: "calendar", label: "📅 יומן BabiTk" },
  { id: "premium", label: "⭐ מנוי" },
  { id: "tags", label: "🏷 ניהול תגיות" },
  { id: "boards", label: "📋 הגדרות בורדים" },
  { id: "trash", label: "🗑 סל מחזור" },
];

function OfflineNotice({ children }: { children: string }) {
  return (
    <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      {children}
    </p>
  );
}

export function SettingsPanel({
  userId,
  summary,
  onOpenPaywall: _onOpenPaywall,
  onClose,
  onUsageChanged,
  onLogout,
  cloudAccount,
  initialSection = "menu",
}: SettingsPanelProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const isAdmin = false;
  const cloudBackend = hasCloudAccount(cloudAccount);
  const showNotifications = cloudBackend;

  const menuItems = (showNotifications
    ? SETTINGS_MENU_ITEMS
    : SETTINGS_MENU_ITEMS.filter((item) => item.id !== "notifications")
  ).concat(isAdmin ? [{ id: "admin" as const, label: "🛡 ניהול משתמשים" }] : []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="max-h-[85vh] w-full max-w-md min-w-[min(100%,20rem)] overflow-y-auto rounded-xl bg-white p-3 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="settings-title"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="settings-title" className="text-sm font-bold">
            {section === "menu"
              ? "הגדרות"
              : section === "boards"
                ? "הגדרות בורדים"
                : section === "notifications"
                  ? "התראות"
                  : SETTINGS_MENU_ITEMS.find((item) => item.id === section)?.label ??
                    (section === "admin" ? "🛡 ניהול משתמשים" : "")}
          </h2>
          <div className="flex gap-2">
            {section !== "menu" ? (
              <button
                type="button"
                onClick={() => setSection("menu")}
                className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
              >
                חזור
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50"
            >
              סגור
            </button>
          </div>
        </div>

        {section === "menu" ? (
          <>
            <div className="divide-y divide-slate-100">
              {menuItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className="w-full py-3 text-right text-sm text-slate-700 hover:bg-slate-50"
                >
                  {item.id === "babisnap" ? (
                    <span className="inline-flex items-center gap-1.5">
                      <img
                        src={babisnapLogo}
                        alt=""
                        width={20}
                        height={20}
                        className="h-[20px] w-[20px] shrink-0 rounded-full"
                      />
                      <span>{item.label}</span>
                    </span>
                  ) : (
                    item.label
                  )}
                </button>
              ))}
            </div>
            <AppDownloadLink
              logo
              className="mt-3 block w-full rounded-lg border border-slate-300 py-3 text-center text-sm font-semibold text-slate-800 hover:bg-slate-50"
            />
            {onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="mt-4 flex min-h-11 w-full items-center justify-center rounded-xl border border-red-200 bg-red-50 py-3 text-sm font-bold text-red-700 hover:bg-red-100"
              >
                התנתק
              </button>
            ) : null}
          </>
        ) : null}

        {section === "user" ? (
          cloudBackend ? (
            <ErrorBoundary
              fallback={
                <p className="text-sm text-slate-500">
                  לא ניתן לטעון את הגדרות המשתמש. רעננו את הדף ונסו שוב.
                </p>
              }
            >
              <UserSettings />
            </ErrorBoundary>
          ) : (
            <OfflineNotice>
              מצב מקומי — הנתונים נשמרים בדפדפן בלבד. אין סנכרון ענן או פרופיל שרת.
            </OfflineNotice>
          )
        ) : null}
        {section === "notifications" && showNotifications ? (
          cloudBackend ? (
            <NotificationPrefs />
          ) : (
            <OfflineNotice>התראות חיות דורשות חשבון ענן.</OfflineNotice>
          )
        ) : null}
        {section === "whatsapp" ? (
          cloudBackend ? (
            <PhoneLinkSettings userId={userId} summary={summary} />
          ) : (
            <OfflineNotice>
              חיבור WhatsApp דורש חשבון ענן. במצב מקומי אפשר לערוך פריטים שנשמרו בדפדפן בלבד.
            </OfflineNotice>
          )
        ) : null}
        {section === "voice" ? <VoiceRecordingSettings summary={summary} /> : null}
        {section === "babisnap" ? (
          cloudBackend ? (
            <BabiSnapSettings />
          ) : (
            <OfflineNotice>חיבור BabiSnap דורש חשבון ענן.</OfflineNotice>
          )
        ) : null}
        {section === "api_tokens" ? (
          cloudBackend ? (
            <ApiTokensSettings />
          ) : (
            <OfflineNotice>ניהול טוקנים לגישת API דורש חשבון ענן.</OfflineNotice>
          )
        ) : null}
        {section === "notebook" ? <NotebookScanSettings summary={summary} /> : null}
        {section === "text" ? <TextCaptureSettings summary={summary} /> : null}
        {section === "calendar" ? <GoogleCalendarLink userId={userId} /> : null}
        {section === "premium" ? (
          <PremiumSettings summary={summary} onChanged={onUsageChanged} />
        ) : null}
        {section === "tags" ? <TagSettings active /> : null}
        {section === "boards" ? <BoardSettingsPanel /> : null}
        {section === "trash" ? <TrashSettings userId={userId} /> : null}
      </div>
    </div>
  );
}

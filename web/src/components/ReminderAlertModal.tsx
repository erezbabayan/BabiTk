import { createPortal } from "react-dom";

import type { ReminderAlertItem } from "../hooks/useReminderAlerts";
import type { AlertSnoozeKind } from "../lib/resolve-item-reminder";

interface ReminderAlertModalProps {
  alert: ReminderAlertItem | null;
  onDismiss: () => void;
  onAcknowledge: () => void;
  onOpen?: () => void;
  onComplete?: () => void;
  onSnooze?: (kind: AlertSnoozeKind) => void;
}

export function ReminderAlertModal({
  alert,
  onDismiss,
  onAcknowledge,
  onOpen,
  onComplete,
  onSnooze,
}: ReminderAlertModalProps) {
  if (!alert) return null;

  const canSnooze = Boolean(onSnooze && alert.itemId);

  return createPortal(
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/45 p-4"
      onClick={onDismiss}
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="reminder-alert-title"
        aria-describedby="reminder-alert-body"
        className="w-full max-w-sm animate-[reminderPop_280ms_ease-out] rounded-2xl border border-amber-200 bg-white p-5 shadow-2xl"
        dir="rtl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
            תזכורת
          </p>
          <span aria-hidden className="text-2xl">
            🔔
          </span>
        </div>
        <h2 id="reminder-alert-title" className="text-lg font-bold text-slate-900">
          {alert.title}
        </h2>
        <p
          id="reminder-alert-body"
          className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600"
        >
          {alert.body}
        </p>
        <div className="mt-5 flex flex-col gap-2.5">
          {onComplete ? (
            <button
              type="button"
              onClick={() => {
                onComplete();
              }}
              className="min-h-12 w-full rounded-xl bg-emerald-600 px-4 py-3 text-base font-semibold text-white hover:bg-emerald-700"
            >
              בוצע
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              onAcknowledge();
              onOpen?.();
            }}
            className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base font-semibold text-slate-700 hover:bg-slate-50"
          >
            פתח
          </button>
          <button
            type="button"
            onClick={onAcknowledge}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            סמן כנקרא
          </button>
        </div>
        {canSnooze ? (
          <div className="mt-3 border-t border-amber-100 pt-3">
            <p className="mb-2 text-xs font-medium text-slate-500">דחה למועד אחר</p>
            <div className="flex flex-row-reverse flex-nowrap gap-2">
              <button
                type="button"
                onClick={() => onSnooze?.("hour")}
                className="min-h-11 min-w-0 flex-1 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-2 py-2.5 text-center text-sm font-semibold leading-tight text-amber-800 hover:bg-amber-100"
              >
                עוד שעה
              </button>
              <button
                type="button"
                onClick={() => onSnooze?.("tomorrow")}
                className="min-h-11 min-w-0 flex-1 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-2 py-2.5 text-center text-sm font-semibold leading-tight text-amber-800 hover:bg-amber-100"
              >
                מחר 09:00
              </button>
              <button
                type="button"
                onClick={() => onSnooze?.("week")}
                aria-label="דחה לשבוע הבא"
                className="min-h-11 min-w-0 flex-1 whitespace-nowrap rounded-xl border border-amber-300 bg-amber-50 px-2 py-2.5 text-center text-sm font-semibold leading-tight text-amber-800 hover:bg-amber-100"
              >
                שבוע הבא
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="mt-3 min-h-11 rounded-xl border border-transparent px-3 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
          >
            מאוחר יותר
          </button>
        )}
      </div>
      <style>{`
        @keyframes reminderPop {
          from { opacity: 0; transform: translateY(12px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
    </div>,
    document.body,
  );
}

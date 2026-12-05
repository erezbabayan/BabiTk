import { useEffect, useState } from "react";
import { AppState } from "react-native";

import {
  runAutoUpdateCheck,
  subscribeAppUpdate,
  type AvailableUpdate,
} from "../lib/app-update-check";

/** Update prompt state. Checks on mount and on every return to foreground (rate-limited inside). */
export function useAppUpdate(enabled: boolean): AvailableUpdate | null {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);

  useEffect(() => subscribeAppUpdate(setUpdate), []);

  useEffect(() => {
    if (!enabled) return;
    void runAutoUpdateCheck();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void runAutoUpdateCheck();
    });
    return () => sub.remove();
  }, [enabled]);

  return update;
}

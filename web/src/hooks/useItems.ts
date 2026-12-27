import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  buildApproveInboxPatch,
  buildCompleteTaskPatch,
  buildToggleActionablePatch,
  withEditedItemType,
} from "../lib/item-board-actions";
import {
  buildArchivePatch,
  buildSoftDeletePatch,
  resolveRestoreFromArchivePatch,
  resolveRestoreFromTrashPatch,
} from "../lib/item-restore";
import {
  buildAfterReminderSentPatch,
  buildClearReminderPatch,
  buildManualReminderPatch,
  buildTaskReminderUpdate,
  snoozePresetIsos,
  type ReminderRecurrence,
} from "../lib/resolve-item-reminder";
import { dispatchWhatsAppItemReminder } from "../lib/whatsapp-reminders";

import type { ItemEditInput } from "../components/ItemEditModal";
import { withChecklist, type ChecklistEntry } from "../lib/checklist";

import {
  applyColumnPatch,
  buildColumnMovePatch,
  getItemColumn,
  isActiveBoardItem,
  itemsInColumn,
  sortColumnItems,
  type DashboardColumn,
} from "../lib/item-columns";

import {

  getDemoItems,

  getDemoItemsSnapshot,

  updateDemoItem,

} from "../lib/demo-store";

import { isDemoMode, requireSupabase } from "../lib/supabase";
import { collectPagedRows } from "../lib/supabase-paginate";
import { applyItemRealtimeChange } from "../lib/realtime-items";
import {
  clientCaptureId,
  mergeOptimisticRows,
  OPTIMISTIC_ITEMS_EVENT,
  OPTIMISTIC_ROLLBACK_EVENT,
} from "../lib/optimistic-capture";
import { completeItemApi } from "../lib/api";
import { shouldUseLegacyCompleteApi } from "../lib/board-search";
import { queueGoogleCalendarItemSync } from "../lib/google-calendar-client";

import { useConvexBackend } from "../lib/data-backend";

import { useConvexUserId } from "./useConvexUserId";
import { useItemsConvex, type BoardSecondaryLoad } from "./useItemsConvex";
import { useVoicePlaceholderRepair } from "./useVoicePlaceholderRepair";
import { useIncomingContextParse } from "./useIncomingContextParse";

import type { MindtaskerItem } from "../types";
import { buildPriorityTogglePatch } from "../lib/item-priority";



const ITEM_SELECT = `
  id, user_id, title, content, is_actionable, status, due_date, tags,
  source_material_id, sort_order, created_at, updated_at, last_interacted_at,
  completed_at, calendar_event_id, deleted_at, metadata,
  source_materials (id, source_type, storage_url, raw_text, metadata)
`;



const DEMO_POLL_MS = 8000;

export function useItems(
  userId: string | undefined,
  email?: string,
  secondary?: BoardSecondaryLoad,
) {
  const convexBackend = useConvexBackend();
  const { convexUserId, resolving: convexUserResolving } = useConvexUserId(userId, email);
  const convex = useItemsConvex(convexUserId, convexBackend, secondary);
  const supabase = useItemsSupabase(userId, !convexBackend);

  if (!convexBackend) {
    return { ...supabase, convexUserId };
  }

  return {
    ...convex,
    convexUserId,
    loading:
      convex.loading ||
      (Boolean(userId) && convexUserResolving && !convexUserId),
  };
}

function useItemsSupabase(userId: string | undefined, enabled: boolean) {

  const [items, setItems] = useState<MindtaskerItem[]>([]);
  const optimisticRef = useRef<MindtaskerItem[]>([]);

  useEffect(() => {
    function onOptimistic(event: Event) {
      const next = (event as CustomEvent<{ items?: MindtaskerItem[] }>).detail?.items ?? [];
      if (next.length === 0) return;
      optimisticRef.current = mergeOptimisticRows(optimisticRef.current, next);
      setItems((prev) => mergeOptimisticRows(prev, next));
    }
    function onRollback(event: Event) {
      const ids = new Set((event as CustomEvent<{ ids?: string[] }>).detail?.ids ?? []);
      if (ids.size === 0) return;
      optimisticRef.current = optimisticRef.current.filter((item) => !ids.has(item.id));
      setItems((prev) => prev.filter((item) => !ids.has(item.id)));
    }
    window.addEventListener(OPTIMISTIC_ITEMS_EVENT, onOptimistic);
    window.addEventListener(OPTIMISTIC_ROLLBACK_EVENT, onRollback);
    return () => {
      window.removeEventListener(OPTIMISTIC_ITEMS_EVENT, onOptimistic);
      window.removeEventListener(OPTIMISTIC_ROLLBACK_EVENT, onRollback);
    };
  }, []);

  const [loading, setLoading] = useState(true);

  const syncVersionRef = useRef<number | null>(null);

  const refreshInFlightRef = useRef(false);
  const refreshQueuedRef = useRef(false);
  const refreshGenerationRef = useRef(0);



  const refresh = useCallback(async () => {

    if (!enabled) {

      setLoading(false);

      return;

    }

    if (!userId) {

      setItems([]);

      setLoading(false);

      return;

    }

    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return;
    }

    refreshInFlightRef.current = true;
    const generation = refreshGenerationRef.current;



    try {

    if (isDemoMode) {
      const snapshot = await getDemoItemsSnapshot(syncVersionRef.current);
      if (generation !== refreshGenerationRef.current) return;
      syncVersionRef.current = snapshot.version;
      optimisticRef.current = [];
      setItems(snapshot.items);
      return;
    }



    const supabase = requireSupabase();
    const data = await collectPagedRows((from, to) =>
      supabase
        .from("mindtasker_items")
        .select(ITEM_SELECT)
        .eq("user_id", userId)
        .is("deleted_at", null)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false })
        .range(from, to),
    );

    if (generation !== refreshGenerationRef.current) return;
    const server = data as unknown as MindtaskerItem[];
    const seen = new Set(server.map((row) => row.id));
    for (const row of server) {
      const capture = clientCaptureId(row);
      if (capture) seen.add(capture);
    }
    optimisticRef.current = optimisticRef.current.filter((item) => !seen.has(item.id));
    setItems(mergeOptimisticRows(server, optimisticRef.current));

    } catch (error) {
      console.error(error);
    } finally {

      refreshInFlightRef.current = false;
      setLoading(false);
      if (refreshQueuedRef.current) {
        refreshQueuedRef.current = false;
        void refresh();
      }

    }

  }, [enabled, userId]);

  const patchVoiceItem = useCallback(
    (id: string, patch: Pick<MindtaskerItem, "title" | "content">) => {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  useVoicePlaceholderRepair(items, enabled && Boolean(userId) && !isDemoMode, patchVoiceItem);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    void refresh();
  }, [enabled, refresh]);



  useEffect(() => {

    if (!enabled || !userId || isDemoMode) return;



    const supabase = requireSupabase();
    const channel = supabase
      .channel(`mindtasker-items-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "mindtasker_items",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          setItems((prev) => applyItemRealtimeChange(prev, payload));
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };

  }, [enabled, userId]);



  useEffect(() => {
    if (!enabled || !userId || !isDemoMode) return;

    let timer: ReturnType<typeof setInterval> | null = null;

    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh();
    };

    const start = () => {
      if (timer) return;
      timer = setInterval(tick, DEMO_POLL_MS);
    };

    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };

    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        tick();
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, userId, refresh]);



  const updateItem = useCallback(

    async (id: string, patch: Record<string, unknown>) => {

      if (!enabled) return;

      const typedPatch = patch as Partial<MindtaskerItem>;
      if (typeof typedPatch.deleted_at === "string" && typedPatch.deleted_at) {
        refreshGenerationRef.current += 1;
      }
      setItems((prev) => {
        if (typeof typedPatch.deleted_at === "string" && typedPatch.deleted_at) {
          return prev.filter((item) => item.id !== id);
        }
        return prev.map((item) =>
          item.id === id ? ({ ...item, ...typedPatch } as MindtaskerItem) : item,
        );
      });

      try {
        if (isDemoMode) {
          await updateDemoItem(id, typedPatch);
          return;
        }

        const supabase = requireSupabase();
        const isRestore = typedPatch.deleted_at === null;
        let query = supabase.from("mindtasker_items").update(patch).eq("id", id);
        if (!isRestore) {
          query = query.is("deleted_at", null);
        }
        const { error } = await query;
        if (error) throw error;
        queueGoogleCalendarItemSync(id, patch);
      } catch (error) {
        await refresh();
        throw error;
      }

    },

    [enabled, refresh],

  );

  useIncomingContextParse(
    items,
    userId,
    enabled && Boolean(userId),
    updateItem,
  );



  const applyItemPatches = useCallback(

    async (updates: { id: string; patch: Record<string, unknown> }[]) => {

      if (!enabled || updates.length === 0) return;

      const merged = new Map<string, Record<string, unknown>>();
      for (const { id, patch } of updates) {
        merged.set(id, { ...(merged.get(id) ?? {}), ...patch });
      }
      const normalized = [...merged.entries()].map(([id, patch]) => ({ id, patch }));

      if (
        [...merged.values()].some(
          (patch) => typeof patch.deleted_at === "string" && patch.deleted_at,
        )
      ) {
        refreshGenerationRef.current += 1;
      }
      setItems((prev) =>
        prev.flatMap((item) => {
          const patch = merged.get(item.id);
          if (!patch) return [item];
          if (typeof patch.deleted_at === "string" && patch.deleted_at) return [];
          return [{ ...item, ...patch } as MindtaskerItem];
        }),
      );

      if (isDemoMode) {

        for (const { id, patch } of normalized) {

          await updateDemoItem(id, patch as Partial<MindtaskerItem>);

        }

        return;

      }



      const supabase = requireSupabase();
      try {
        await Promise.all(
          normalized.map(async ({ id, patch }) => {
            const isRestore = (patch as { deleted_at?: unknown }).deleted_at === null;
            let query = supabase.from("mindtasker_items").update(patch).eq("id", id);
            if (!isRestore) {
              query = query.is("deleted_at", null);
            }
            const { error } = await query;
            if (error) throw error;
            queueGoogleCalendarItemSync(id, patch);
          }),
        );
      } catch (error) {
        await refresh();
        throw error;
      }

    },

    [enabled, refresh],

  );



  const toggleActionable = useCallback(

    async (item: MindtaskerItem) => {

      if (!enabled) return;

      await updateItem(item.id, buildToggleActionablePatch(item));

    },

    [enabled, updateItem],

  );



  const approveInboxItem = useCallback(

    async (item: MindtaskerItem) => {

      if (!enabled) return;

      await updateItem(item.id, buildApproveInboxPatch(item));

    },

    [enabled, updateItem],

  );



  const completeTask = useCallback(

    async (item: MindtaskerItem) => {

      if (!enabled) return;

      // Only the retired Express API has PATCH /api/items/:id/complete. On GitHub Pages
      // (no VITE_API_URL) that call always failed (405) before falling back, delaying the tap.
      if (!isDemoMode && shouldUseLegacyCompleteApi(import.meta.env.VITE_API_URL)) {
        try {
          await completeItemApi(item.id);
          await refresh();
          return;
        } catch {
          // Local patch if the complete API is not deployed yet.
        }
      }

      await updateItem(item.id, buildCompleteTaskPatch());

    },

    [enabled, refresh, updateItem],

  );



  const snoozeTask = useCallback(

    async (
      item: MindtaskerItem,
      dueDate: string,
      recurrence?: ReminderRecurrence | null,
    ) => {

      if (!enabled) return;

      const reminder = buildManualReminderPatch(item, dueDate, recurrence);

      if (isDemoMode) {

        await updateItem(item.id, {

          ...reminder,

          last_interacted_at: new Date().toISOString(),

        });

        return;

      }



      await updateItem(item.id, {

        ...reminder,

        last_interacted_at: new Date().toISOString(),

      });

    },

    [enabled, updateItem],

  );



  const clearReminder = useCallback(

    async (item: MindtaskerItem) => {

      if (!enabled) return;

      const reminder = buildClearReminderPatch(item);

      await updateItem(item.id, {

        ...reminder,

        last_interacted_at: new Date().toISOString(),

      });

    },

    [enabled, updateItem],

  );

  const markReminderFired = useCallback(
    async (item: MindtaskerItem, fireAt?: string) => {
      if (!enabled) return;
      const firedAt = fireAt ?? item.due_date ?? undefined;
      await dispatchWhatsAppItemReminder(item.id, firedAt).catch(() => undefined);
      const after = buildAfterReminderSentPatch(item, {
        firedAt,
      });
      await updateItem(item.id, {
        ...(after.due_date !== undefined ? { due_date: after.due_date } : {}),
        metadata: after.metadata,
      });
    },
    [enabled, updateItem],
  );

  const restoreArchiveItem = useCallback(

    async (item: MindtaskerItem) => {

      if (!enabled) return;

      await updateItem(item.id, resolveRestoreFromArchivePatch(item));

    },

    [enabled, updateItem],

  );



  const archiveItem = useCallback(

    async (item: MindtaskerItem) => {

      await updateItem(item.id, buildArchivePatch(item));

    },

    [updateItem],

  );



  const deleteItem = useCallback(

    async (item: MindtaskerItem) => {

      await updateItem(item.id, buildSoftDeletePatch(item));

    },

    [updateItem],

  );



  const restoreDeletedItem = useCallback(
    async (item: MindtaskerItem) => {
      await updateItem(item.id, resolveRestoreFromTrashPatch(item));
    },
    [updateItem],
  );

  const restoreCompletedTask = useCallback(

    async (item: MindtaskerItem) => {

      await updateItem(item.id, {

        status: "pending",

        completed_at: null,

        last_interacted_at: new Date().toISOString(),

      });

    },

    [updateItem],

  );



  const editItem = useCallback(

    async (item: MindtaskerItem, input: ItemEditInput) => {

      const title = input.title.trim();

      if (!title) {

        throw new Error("כותרת חובה");

      }



      const typed = withEditedItemType(item, input.is_actionable);
      const patch: Record<string, unknown> = {
        title,
        content: input.content.trim(),
        tags: input.tags,
        is_actionable: typed.is_actionable,
        status: typed.status,
        completed_at: typed.completed_at,
        last_interacted_at: new Date().toISOString(),
        metadata: typed.metadata,
      };

      const reminder = buildTaskReminderUpdate(typed, {
        title,
        content: input.content.trim(),
        due_date: input.due_date,
        recurrence: input.recurrence,
      });

      patch.due_date = reminder.dueDate;
      patch.metadata = reminder.metadata;
      if (input.checklist) {
        patch.metadata = withChecklist(patch.metadata, input.checklist);
      }

      await updateItem(item.id, patch);

    },

    [updateItem],

  );



  const updateTags = useCallback(

    async (item: MindtaskerItem, tags: string[]) => {

      await updateItem(item.id, {

        tags,

        last_interacted_at: new Date().toISOString(),

      });

    },

    [updateItem],

  );

  const toggleChecklist = useCallback(
    async (item: MindtaskerItem, checklist: ChecklistEntry[]) => {
      await updateItem(item.id, {
        metadata: withChecklist(item.metadata, checklist),
        last_interacted_at: new Date().toISOString(),
      });
    },
    [updateItem],
  );

  const togglePriority = useCallback(

    async (item: MindtaskerItem, priority: boolean) => {

      await updateItem(item.id, buildPriorityTogglePatch(item, priority));

    },

    [updateItem],

  );



  const moveToColumn = useCallback(

    async (item: MindtaskerItem, target: DashboardColumn) => {

      const source = getItemColumn(item);

      if (!source || source === target) return;

      await updateItem(item.id, buildColumnMovePatch(target, item.metadata));

    },

    [updateItem],

  );



  const placeItem = useCallback(

    async (

      itemId: string,

      targetColumn: DashboardColumn,

      beforeItemId: string | null,

    ) => {

      const item = items.find((entry) => entry.id === itemId);

      if (!item) return;



      const sourceColumn = getItemColumn(item);

      const movedItem =

        sourceColumn === targetColumn ? item : applyColumnPatch(item, targetColumn);



      let targetList = sortColumnItems(

        items

          .map((entry) => (entry.id === itemId ? movedItem : entry))

          .filter((entry) => getItemColumn(entry) === targetColumn),

      ).filter((entry) => entry.id !== itemId);



      const insertAt = beforeItemId

        ? targetList.findIndex((entry) => entry.id === beforeItemId)

        : targetList.length;



      if (insertAt >= 0) {

        targetList.splice(insertAt, 0, movedItem);

      } else {

        targetList.push(movedItem);

      }



      if (sourceColumn === targetColumn) {

        const previous = sortColumnItems(itemsInColumn(items, targetColumn));

        const nextIds = targetList.map((entry) => entry.id);

        const previousIds = previous.map((entry) => entry.id);

        if (nextIds.join("|") === previousIds.join("|")) {

          return;

        }

      }



      const updates = new Map<string, Record<string, unknown>>();



      if (sourceColumn !== targetColumn) {

        updates.set(itemId, buildColumnMovePatch(targetColumn, item.metadata));

      }



      targetList.forEach((entry, index) => {

        const nextOrder = (index + 1) * 10;

        if ((entry.sort_order ?? 0) !== nextOrder || entry.id === itemId) {

          const existing = updates.get(entry.id) ?? {};

          updates.set(entry.id, { ...existing, sort_order: nextOrder });

        }

      });



      await applyItemPatches(

        [...updates.entries()].map(([id, patch]) => ({ id, patch })),

      );

    },

    [items, applyItemPatches],

  );



  const inbox = useMemo(
    () => sortColumnItems(itemsInColumn(items, "inbox")),
    [items],
  );

  const todayTasks = useMemo(
    () => sortColumnItems(itemsInColumn(items, "today")),
    [items],
  );

  const notes = useMemo(
    () => sortColumnItems(itemsInColumn(items, "notes")),
    [items],
  );

  const inboxArchive = useMemo(
    () =>
      items.filter(
        (item) =>
          isActiveBoardItem(item) && item.status === "snoozed_archive" && item.is_actionable,
      ),
    [items],
  );

  const notesArchive = useMemo(
    () =>
      items.filter(
        (item) =>
          isActiveBoardItem(item) && item.status === "snoozed_archive" && !item.is_actionable,
      ),
    [items],
  );

  const completedTasks = useMemo(
    () =>
      items.filter(
        (item) => isActiveBoardItem(item) && item.is_actionable && item.status === "completed",
      ),
    [items],
  );



  if (!enabled) {

    return {

      loading: false,

      convexUserId: undefined,

      inbox: [],

      todayTasks: [],

      notes: [],

      inboxArchive: [],

      notesArchive: [],

      completedTasks: [],

      toggleActionable: async () => {},

      approveInboxItem: async () => {},

      completeTask: async () => {},

      snoozeTask: async () => {},

      clearReminder: async () => {},

      markReminderFired: async () => {},

      restoreArchiveItem: async () => {},

      archiveItem: async () => {},

      deleteItem: async () => {},

      restoreDeletedItem: async () => {},

      restoreCompletedTask: async () => {},

      editItem: async () => {},

      updateTags: async () => {},

      togglePriority: async () => {},

      toggleChecklist: async () => {},

      moveToColumn: async () => {},

      placeItem: async () => {},

      updateItem: async () => {},

      refresh: async () => {},

    };

  }



  return {

    loading,

    convexUserId: undefined,

    inbox,

    todayTasks,

    notes,

    inboxArchive,

    notesArchive,

    completedTasks,

    toggleActionable,

    approveInboxItem,

    completeTask,

    snoozeTask,

    clearReminder,

    markReminderFired,

    restoreArchiveItem,

    archiveItem,

    deleteItem,

    restoreDeletedItem,

    restoreCompletedTask,

    editItem,

    updateTags,

    togglePriority,

    toggleChecklist,

    moveToColumn,

    placeItem,

    updateItem,

    refresh,

  };

}



export function snoozePresets() {
  return snoozePresetIsos();
}



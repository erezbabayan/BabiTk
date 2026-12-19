-- DB performance & security hardening (weekly maintenance 2026-12-19).
--
-- 1a. mindtasker_items: two permissive SELECT policies (active items + trash within
--     30 days) are evaluated for every SELECT. Merge them into ONE permissive policy
--     with exactly the same effective logic:
--       old: ((uid = user_id) AND deleted_at IS NULL)
--         OR ((uid = user_id) AND deleted_at IS NOT NULL AND deleted_at > now() - '30 days')
--       new: (uid = user_id) AND (deleted_at IS NULL OR deleted_at > now() - '30 days')
--     (deleted_at IS NOT NULL AND deleted_at > X  ==  deleted_at > X, since NULL > X is NULL.)
--     Role scope stays TO public (as before); (select auth.uid()) keeps the initPlan optimization.
--
-- 1b. Drop only indexes that are exact duplicates of an existing index:
--       users_stripe_customer_id_idx  -> duplicate of UNIQUE users_stripe_customer_id_key
--       snap_users_email_idx          -> duplicate prefix of UNIQUE snap_users_email_install_key (email, install_id)
--     Kept on purpose (not duplicates, serve live/rare flows):
--       mindtasker_items_whatsapp_message_id_idx (WhatsApp dedup lookups)
--       mindtasker_items_user_notes_idx, mindtasker_items_user_pending_tasks_idx (partial list indexes)
--       mindtasker_items_tags_gin_idx (only tags index)
--       user_ingest_lessons_user_idx (user_id, updated_at desc; also covers FK user_id)
--
-- 5. SECURITY DEFINER search RPCs: no web/mobile client calls them.
--       search_items_for_user -> backend only, via service_role (getSupabaseAdmin)
--       search_notes_for_user -> legacy, no callers
--     Both already scope rows to auth.uid() for non-service_role callers; revoking direct
--     EXECUTE from authenticated removes an unnecessary RPC surface. service_role keeps EXECUTE.
--     resolve_login_email is intentionally left untouched (web + mobile login, anon).

-- 1a
drop policy if exists "Users can view own items" on public.mindtasker_items;
drop policy if exists "Users can view own trash items" on public.mindtasker_items;
drop policy if exists "Users can view own items and recent trash" on public.mindtasker_items;
create policy "Users can view own items and recent trash"
  on public.mindtasker_items
  for select
  to public
  using (
    ((select auth.uid()) = user_id)
    and (
      deleted_at is null
      or deleted_at > (now() - interval '30 days')
    )
  );

-- 1b
drop index if exists public.users_stripe_customer_id_idx;
drop index if exists public.snap_users_email_idx;

-- 5
revoke all on function public.search_items_for_user(uuid, vector, integer, double precision, text) from public, anon, authenticated;
revoke all on function public.search_notes_for_user(uuid, vector, integer, double precision) from public, anon, authenticated;
grant execute on function public.search_items_for_user(uuid, vector, integer, double precision, text) to service_role;
grant execute on function public.search_notes_for_user(uuid, vector, integer, double precision) to service_role;

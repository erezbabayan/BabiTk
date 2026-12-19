-- Rollback for 20261219231000_db_rls_indexes_security_hardening.sql

-- 1a: restore the two original SELECT policies (definitions as left by 20261114200000_rls_auth_initplan.sql)
drop policy if exists "Users can view own items and recent trash" on public.mindtasker_items;
drop policy if exists "Users can view own items" on public.mindtasker_items;
create policy "Users can view own items"
  on public.mindtasker_items
  for select
  using (((select auth.uid()) = user_id) and (deleted_at is null));
drop policy if exists "Users can view own trash items" on public.mindtasker_items;
create policy "Users can view own trash items"
  on public.mindtasker_items
  for select
  using (
    ((select auth.uid()) = user_id)
    and (deleted_at is not null)
    and (deleted_at > (now() - '30 days'::interval))
  );

-- 1b: recreate the duplicate indexes
create index if not exists users_stripe_customer_id_idx
  on public.users (stripe_customer_id)
  where stripe_customer_id is not null;
create index if not exists snap_users_email_idx on public.snap_users (email);

-- 5: restore authenticated EXECUTE (as left by 20261024180000)
grant execute on function public.search_items_for_user(uuid, vector, integer, double precision, text) to authenticated, service_role;
grant execute on function public.search_notes_for_user(uuid, vector, integer, double precision) to authenticated, service_role;

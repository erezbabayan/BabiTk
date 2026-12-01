-- Silent widget refresh: when a board item is created or changes board, title,
-- date or order, ask the widget-refresh-push Edge Function (via pg_net, async,
-- after commit) to send the owner's phone a data-only push. The phone's
-- background task then re-fetches the boards and redraws the home-screen widget.
--
-- * Only users with an app build that understands it (user_push_tokens.push_format
--   = 'headless_v2'); nobody else gets anything.
-- * At most one request per user every 2 seconds (a batch insert sends one).
-- * Metadata-only updates (reminder stamps, context parse) do not fire.
-- * Fail-open: any error is swallowed, the item write never fails because of this.
-- * Auth: the existing vault secret 'babitk_reminder_cron_secret' (same as the
--   reminder cron). No secret in this file, in git or in cron.job.
-- Idempotent: safe to re-run.

create table if not exists public.widget_refresh_state (
  user_id uuid primary key,
  last_requested_at timestamptz not null
);
alter table public.widget_refresh_state enable row level security;
revoke all on table public.widget_refresh_state from public, anon, authenticated;
comment on table public.widget_refresh_state is
  'Per-user throttle for silent widget refresh pushes. Service role / trigger only.';

create or replace function public.request_widget_refresh()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user uuid;
  v_ok boolean;
  v_token text;
begin
  begin
    if tg_op = 'DELETE' then
      v_user := old.user_id;
    else
      v_user := new.user_id;
    end if;
    if v_user is null then
      return null;
    end if;

    if not exists (
      select 1 from public.user_push_tokens t
      where t.user_id = v_user and t.push_format = 'headless_v2'
    ) then
      return null;
    end if;

    insert into public.widget_refresh_state as s (user_id, last_requested_at)
    values (v_user, clock_timestamp())
    on conflict (user_id) do update
      set last_requested_at = excluded.last_requested_at
      where s.last_requested_at < clock_timestamp() - interval '2 seconds'
    returning true into v_ok;
    if v_ok is null then
      return null;
    end if;

    select decrypted_secret into v_token
    from vault.decrypted_secrets
    where name = 'babitk_reminder_cron_secret'
    limit 1;
    if v_token is null or length(v_token) < 16 then
      return null;
    end if;

    perform net.http_post(
      url := 'https://ghibfuinantybqidwadj.supabase.co/functions/v1/widget-refresh-push',
      body := jsonb_build_object('user_id', v_user),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_token
      ),
      timeout_milliseconds := 10000
    );
  exception when others then
    raise warning 'widget refresh request skipped (%)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function public.request_widget_refresh() from public, anon, authenticated;

comment on function public.request_widget_refresh() is
  'AFTER trigger on mindtasker_items: async pg_net call to widget-refresh-push. Fail-open, throttled.';

drop trigger if exists mindtasker_items_widget_refresh_insert on public.mindtasker_items;
create trigger mindtasker_items_widget_refresh_insert
  after insert on public.mindtasker_items
  for each row execute function public.request_widget_refresh();

drop trigger if exists mindtasker_items_widget_refresh_update on public.mindtasker_items;
create trigger mindtasker_items_widget_refresh_update
  after update on public.mindtasker_items
  for each row
  when (
    old.status is distinct from new.status
    or old.is_actionable is distinct from new.is_actionable
    or old.title is distinct from new.title
    or old.content is distinct from new.content
    or old.due_date is distinct from new.due_date
    or old.deleted_at is distinct from new.deleted_at
    or old.sort_order is distinct from new.sort_order
  )
  execute function public.request_widget_refresh();

drop trigger if exists mindtasker_items_widget_refresh_delete on public.mindtasker_items;
create trigger mindtasker_items_widget_refresh_delete
  after delete on public.mindtasker_items
  for each row execute function public.request_widget_refresh();

-- Daily trash purge: permanently delete items that were soft-deleted more than
-- 30 days ago (trash bin retention).
--
-- Why: the same rule lives in the Node backend (purgeExpiredDeletedItems,
-- TRASH_RETENTION_DAYS = 30 in backend/src/services/cron.service.ts), but that
-- scheduler does not run in production, so expired trash was never removed.
-- This runs it inside the database with pg_cron, next to the other daily purge
-- jobs (babitk-cron-history-purge 03:17 UTC, babitk-inbound-seen-purge 03:23 UTC).
--
-- Scope: only rows with deleted_at set AND older than 30 days. Active items
-- (deleted_at is null) and trash younger than 30 days are never touched.
-- Same semantics as the backend: deleted_at is not null and deleted_at < cutoff.
--
-- No secret is needed: the job is a plain DELETE run by pg_cron as the database owner.
-- Idempotent: safe to re-run (unschedules the job by name before scheduling it).
-- Rollback: select cron.unschedule('babitk-trash-purge');

create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'babitk-trash-purge';
end;
$$;

-- 03:29 UTC daily, offset from the other daily purge jobs (03:17 and 03:23 UTC).
select cron.schedule(
  'babitk-trash-purge',
  '29 3 * * *',
  $job$delete from public.mindtasker_items where deleted_at is not null and deleted_at < now() - interval '30 days'$job$
);

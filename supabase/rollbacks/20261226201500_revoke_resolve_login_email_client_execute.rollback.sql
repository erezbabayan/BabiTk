-- Rollback for 20261226201500_revoke_resolve_login_email_client_execute.sql
-- Restores the direct client grants left by 20261023000000_resolve_login_email_throttle.sql.

grant execute on function public.resolve_login_email(text) to anon, authenticated;

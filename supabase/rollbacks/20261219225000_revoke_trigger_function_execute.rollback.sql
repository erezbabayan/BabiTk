-- Rollback for 20261219225000_revoke_trigger_function_execute.sql
-- Restores the grants left by 20261024180000_revoke_anon_security_definer.sql.

grant execute on function public.handle_new_user() to authenticated, service_role;
grant execute on function public.guard_phone_verification() to authenticated, service_role;

-- Security: revoke direct EXECUTE on trigger-only SECURITY DEFINER functions.
-- Supabase advisor: "Signed-In Users Can Execute SECURITY DEFINER Function".
--   public.handle_new_user()          -> trigger on_auth_user_created on auth.users
--   public.guard_phone_verification() -> trigger users_guard_phone_verification on public.users
-- 20261024180000 already revoked PUBLIC/anon but re-granted authenticated.
-- Trigger functions are invoked by the trigger machinery, which does not check
-- the EXECUTE privilege of the user running the INSERT/UPDATE, so signup and
-- phone verification keep working. Neither function is called via RPC anywhere.

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.guard_phone_verification() from public, anon, authenticated;

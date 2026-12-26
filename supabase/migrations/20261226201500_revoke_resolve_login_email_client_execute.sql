-- Stage 2 of the login lookup hardening (stage 1: PR #291, 2026-12-21).
-- Web and mobile now resolve a username to an email through the Edge Function
-- resolve-login-email, which calls this RPC server-side with service_role.
-- The direct client grant was kept temporarily in stage 1; retained API logs
-- showed no direct calls to /rest/v1/rpc/resolve_login_email afterwards.
--
-- Revoke direct EXECUTE from clients. service_role keeps its explicit grant
-- (live ACL: postgres=X, anon=X, authenticated=X, service_role=X), so the
-- Edge Function keeps working. The function body is unchanged.

revoke all on function public.resolve_login_email(text) from public, anon, authenticated;

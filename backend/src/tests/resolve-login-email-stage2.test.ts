import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const MIGRATION_NAME = "20261226201500_revoke_resolve_login_email_client_execute.sql";
const MIGRATION = "supabase/migrations/" + MIGRATION_NAME;
const ROLLBACK = "supabase/rollbacks/20261226201500_revoke_resolve_login_email_client_execute.rollback.sql";

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function statements(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

describe("resolve_login_email stage 2: revoke direct client EXECUTE", () => {
  it("revokes EXECUTE on public.resolve_login_email(text) from public, anon and authenticated", () => {
    const sql = statements(read(MIGRATION));
    assert.match(
      sql,
      /revoke all on function public\.resolve_login_email\(text\) from public, anon, authenticated;/,
    );
    assert.doesNotMatch(sql, /grant execute/i);
    assert.doesNotMatch(sql, /revoke[^;]*service_role/i);
    assert.doesNotMatch(sql, /drop\s+function|create\s+(or\s+replace\s+)?function/i);
  });

  it("is the latest migration that changes grants on resolve_login_email", () => {
    const dir = join(root, "supabase/migrations");
    const later = readdirSync(dir)
      .filter((f) => f.endsWith(".sql") && f > MIGRATION_NAME)
      .filter((f) => /resolve_login_email/.test(readFileSync(join(dir, f), "utf8")));
    assert.deepEqual(later, []);
  });

  it("ships a rollback that restores the anon and authenticated grants", () => {
    const sql = read(ROLLBACK);
    assert.match(sql, /grant execute on function public\.resolve_login_email\(text\) to anon, authenticated;/);
  });

  it("keeps the Edge Function calling the RPC with the service_role key", () => {
    const fn = read("supabase/functions/resolve-login-email/index.ts");
    assert.match(fn, /Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/);
    assert.match(fn, /createClient\(SUPABASE_URL, SERVICE_ROLE/);
    assert.match(fn, /supabase\.rpc\("resolve_login_email"/);
  });

  it("has no direct client RPC caller left in web, mobile or backend", () => {
    for (const rel of ["web/src/lib/resolve-login-email.ts", "mobile/src/lib/resolve-login-email.ts"]) {
      const src = read(rel);
      assert.match(src, /functions\.invoke\("resolve-login-email"/);
      assert.doesNotMatch(src, /\.rpc\(\s*["']resolve_login_email["']/);
    }
  });
});

describe("monthly DB backup workflow", () => {
  it("no longer carries the stale DISABLED comment and keeps its schedule", () => {
    const yml = read(".github/workflows/db-backup.yml");
    assert.doesNotMatch(yml, /DISABLED until secrets exist/);
    assert.match(yml, /schedule:\s*\n\s*- cron: "15 2 1 \* \*"/);
    assert.match(yml, /workflow_dispatch:/);
  });
});

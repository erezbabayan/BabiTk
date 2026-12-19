import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const MIGRATION = "supabase/migrations/20261219231000_db_rls_indexes_security_hardening.sql";
const ROLLBACK = "supabase/rollbacks/20261219231000_db_rls_indexes_security_hardening.rollback.sql";

const strip = (s: string) => s.replace(/--.*$/gm, "");

describe("db rls / indexes / security hardening", () => {
  const sql = strip(readFileSync(join(root, MIGRATION), "utf8"));
  const rb = strip(readFileSync(join(root, ROLLBACK), "utf8"));

  it("merges the two permissive SELECT policies into one with the same logic", () => {
    assert.match(sql, /drop policy if exists "Users can view own items" on public\.mindtasker_items;/);
    assert.match(sql, /drop policy if exists "Users can view own trash items" on public\.mindtasker_items;/);
    const created = sql.match(/create policy[\s\S]*?;/g) ?? [];
    assert.equal(created.length, 1);
    assert.match(created[0], /for select\s+to public/);
    assert.match(created[0], /\(\(select auth\.uid\(\)\) = user_id\)/);
    assert.match(created[0], /deleted_at is null\s+or deleted_at > \(now\(\) - interval '30 days'\)/);
    assert.doesNotMatch(sql, /for (insert|update|delete)/i);
  });

  it("drops only the two duplicate indexes and keeps critical ones", () => {
    const drops = sql.match(/drop index[^;]*;/g) ?? [];
    assert.deepEqual(
      drops.map((d) => d.replace(/\s+/g, " ").trim()).sort(),
      [
        "drop index if exists public.snap_users_email_idx;",
        "drop index if exists public.users_stripe_customer_id_idx;",
      ],
    );
    for (const kept of [
      "mindtasker_items_whatsapp_message_id_idx",
      "mindtasker_items_user_notes_idx",
      "mindtasker_items_user_pending_tasks_idx",
      "mindtasker_items_tags_gin_idx",
      "user_ingest_lessons_user_idx",
      "mindtasker_items_due_reminders_idx",
      "idx_mindtasker_items_trash",
    ]) {
      assert.ok(!sql.includes(kept), `${kept} must not be touched`);
    }
  });

  it("revokes client EXECUTE on the search RPCs but not on resolve_login_email", () => {
    assert.match(sql, /revoke all on function public\.search_items_for_user\(uuid, vector, integer, double precision, text\) from public, anon, authenticated;/);
    assert.match(sql, /revoke all on function public\.search_notes_for_user\(uuid, vector, integer, double precision\) from public, anon, authenticated;/);
    assert.doesNotMatch(sql, /resolve_login_email/);
    assert.doesNotMatch(sql, /drop\s+(function|table|trigger)/i);
  });

  it("ships a rollback restoring policies, indexes and grants", () => {
    assert.match(rb, /create policy "Users can view own items"/);
    assert.match(rb, /create policy "Users can view own trash items"/);
    assert.match(rb, /deleted_at > \(now\(\) - '30 days'::interval\)/);
    assert.match(rb, /create index if not exists users_stripe_customer_id_idx/);
    assert.match(rb, /create index if not exists snap_users_email_idx/);
    assert.match(rb, /grant execute on function public\.search_items_for_user\(uuid, vector, integer, double precision, text\) to authenticated, service_role;/);
    assert.match(rb, /grant execute on function public\.search_notes_for_user\(uuid, vector, integer, double precision\) to authenticated, service_role;/);
  });
});

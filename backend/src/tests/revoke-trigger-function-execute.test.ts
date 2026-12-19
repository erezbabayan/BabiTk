import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const MIGRATION = "supabase/migrations/20261219225000_revoke_trigger_function_execute.sql";
const ROLLBACK = "supabase/rollbacks/20261219225000_revoke_trigger_function_execute.rollback.sql";

describe("trigger function execute revoke", () => {
  it("revokes direct EXECUTE on both trigger-only SECURITY DEFINER functions", () => {
    const sql = readFileSync(join(root, MIGRATION), "utf8");
    assert.match(sql, /revoke all on function public\.handle_new_user\(\) from public, anon, authenticated;/);
    assert.match(sql, /revoke all on function public\.guard_phone_verification\(\) from public, anon, authenticated;/);
    assert.doesNotMatch(sql, /grant execute/i);
    assert.doesNotMatch(sql, /drop\s+(function|trigger)/i);
  });

  it("ships a rollback that restores the authenticated grants", () => {
    const sql = readFileSync(join(root, ROLLBACK), "utf8");
    assert.match(sql, /grant execute on function public\.handle_new_user\(\) to authenticated, service_role;/);
    assert.match(sql, /grant execute on function public\.guard_phone_verification\(\) to authenticated, service_role;/);
  });
});

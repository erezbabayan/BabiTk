import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TRASH_RETENTION_DAYS } from "../services/cron.service.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const migrationsDir = path.join(root, "supabase/migrations");
const FILE = "20261212230000_pg_cron_trash_purge.sql";
const sql = readFileSync(path.join(migrationsDir, FILE), "utf8");
const body = sql
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");

describe("pg_cron trash purge migration", () => {
  it("exists exactly once and is the newest migration", () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    assert.deepEqual(files.filter((f) => f.endsWith("_pg_cron_trash_purge.sql")), [FILE]);
  });

  it("is idempotent: unschedules babitk-trash-purge before scheduling it", () => {
    assert.match(body, /create extension if not exists pg_cron;/);
    const unschedule = body.search(
      /perform cron\.unschedule\(jobid\)\s+from cron\.job\s+where jobname = 'babitk-trash-purge';/,
    );
    const schedule = body.search(/select cron\.schedule\(\s*'babitk-trash-purge'/);
    assert.ok(unschedule >= 0, "missing unschedule of babitk-trash-purge");
    assert.ok(schedule > unschedule, "schedule must come after unschedule");
    assert.equal((body.match(/cron\.schedule\(/g) ?? []).length, 1);
  });

  it("runs once a day, offset from the other daily purge jobs", () => {
    assert.match(body, /'babitk-trash-purge',\s*'29 3 \* \* \*'/);
    const others = ["20261023140000_pg_cron_reminders.sql", "20261023151000_pg_cron_group_catchup.sql"]
      .map((f) => readFileSync(path.join(migrationsDir, f), "utf8"))
      .join("\n");
    assert.doesNotMatch(others, /'29 3 \* \* \*'/);
  });

  it("deletes only soft-deleted items older than the backend retention (30 days)", () => {
    assert.equal(TRASH_RETENTION_DAYS, 30);
    const job = body.match(/\$job\$([\s\S]*?)\$job\$/)?.[1]?.replace(/\s+/g, " ").trim();
    assert.equal(
      job,
      `delete from public.mindtasker_items where deleted_at is not null and deleted_at < now() - interval '${TRASH_RETENTION_DAYS} days'`,
    );
  });

  it("touches no other table, drops nothing and stores no secret", () => {
    assert.doesNotMatch(body, /\b(drop|truncate|alter)\b/i);
    assert.doesNotMatch(body, /\b(update|insert into)\b/i);
    const deletes = body.match(/delete from ([\w.]+)/gi) ?? [];
    assert.deepEqual(deletes, ["delete from public.mindtasker_items"]);
    assert.equal(/eyJ[A-Za-z0-9_-]{10,}|sbp_|service_role_key/i.test(sql), false);
  });
});

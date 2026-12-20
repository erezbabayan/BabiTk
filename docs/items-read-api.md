# BabiTk Read-Only Items API (v1)

Permanent, strictly read-only REST JSON API for reading a user's BabiTk tasks and notes (e.g., morning summary digests) using a revocable Personal Access Token (PAT).

## Base URL

```text
https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api
```

## Security Model

- **Strictly read-only:** Only `GET` (and `OPTIONS` for CORS) are accepted. Any `POST`, `PUT`, `PATCH`, or `DELETE` request is rejected with `405 Method Not Allowed`.
- **Personal Access Token (PAT):** Authenticated via `Authorization: Bearer <YOUR_BABITK_READ_TOKEN>`.
  - Tokens use the `babitk_ro_` prefix and are scoped strictly to `read:items`.
  - Only the SHA-256 hex digest and a non-secret display prefix (`token_prefix`) are stored in `public.personal_access_tokens`. Plaintext tokens are shown **once** at creation time and are never stored or logged.
  - Direct table access to `public.personal_access_tokens` is revoked from `anon` and `authenticated`.
- **User isolation:** The Edge Function resolves the token's `user_id` server-side and scopes every query to that `user_id`. A token for User A cannot read User B's lists, overdue items, or direct `/v1/items/{id}` (returns `404`).
- **No `service_role` exposure:** Clients never receive or use Supabase `service_role` keys.
- **Rate limiting:** 60 requests per 60-second sliding window per token. Exceeding the limit returns `429 Too Many Requests` with a `Retry-After` header.

---

## Endpoints

### 1. Health Check

`GET /health`

No authentication required. Returns zero user data.

```bash
curl -sS "https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api/health"
```

Response (`200 OK`):

```json
{
  "ok": true,
  "service": "babitk-items-read-api",
  "version": "v1"
}
```

---

### 2. Items for a Specific Date

`GET /v1/items?date=YYYY-MM-DD&timezone=Asia/Jerusalem`

Returns all items appearing on `date` in `timezone` (default: `Asia/Jerusalem`), including:
- **Server-side recurring task expansion** matching BabiTk's calendar view (`daily`, `weekdays`, `weekly`, `monthly`).
- **Dated notebook items** (`column: "notebook"`, `is_dated_notebook_item: true`).
- Excludes archived (`snoozed_archive`), completed, and soft-deleted (`deleted_at IS NOT NULL`) items by default.

Query parameters:

| Parameter | Required | Default | Description |
| --- | --- | --- | --- |
| `date` | Yes | — | Target civil date (`YYYY-MM-DD`) |
| `timezone` | No | `Asia/Jerusalem` | Valid IANA timezone |
| `include_completed` | No | `false` | Set `true` to include completed items |
| `include_archived` | No | `false` | Set `true` to include `snoozed_archive` items |
| `limit` | No | `100` | Page size (`1..500`) |
| `cursor` | No | — | Opaque `next_cursor` from a previous page |

```bash
curl -sS \
  -H "Authorization: Bearer <YOUR_BABITK_READ_TOKEN>" \
  "https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api/v1/items?date=2026-12-20&timezone=Asia/Jerusalem"
```

---

### 3. Overdue Tasks

`GET /v1/items/overdue?before=YYYY-MM-DD&timezone=Asia/Jerusalem`

Returns active items from the **tasks** column (`status = "pending"`, `is_actionable = true`) whose stored due date in `timezone` is **strictly before** `before` (excluding `before` itself), not completed, not archived, and not deleted, sorted **oldest to newest**.

Query parameters: `before` (required `YYYY-MM-DD`), `timezone` (default `Asia/Jerusalem`), `limit` (`1..500`), `cursor`.

```bash
curl -sS \
  -H "Authorization: Bearer <YOUR_BABITK_READ_TOKEN>" \
  "https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api/v1/items/overdue?before=2026-12-20&timezone=Asia/Jerusalem"
```

---

### 4. Single Item by ID

`GET /v1/items/{id}?timezone=Asia/Jerusalem`

Returns a single non-deleted item owned by the token's user. Returns `404` if the item does not exist, is soft-deleted, or belongs to another user.

```bash
curl -sS \
  -H "Authorization: Bearer <YOUR_BABITK_READ_TOKEN>" \
  "https://ghibfuinantybqidwadj.supabase.co/functions/v1/items-read-api/v1/items/<ITEM_UUID>?timezone=Asia/Jerusalem"
```

---

## Response Schema

List responses (`/v1/items` and `/v1/items/overdue`) return:

```json
{
  "ok": true,
  "date": "2026-12-20",
  "timezone": "Asia/Jerusalem",
  "count": 1,
  "total_count": 1,
  "next_cursor": null,
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000001",
      "column": "tasks",
      "is_dated_notebook_item": false,
      "type": "task",
      "title": "דוגמה למשימה",
      "content": "תוכן מלא בעברית בדיוק כפי שהוזן",
      "checklist": [
        { "id": "chk-1", "text": "שלב א׳", "done": false, "position": 0 }
      ],
      "tags": ["עבודה"],
      "priority": "normal",
      "status": "pending",
      "archived": false,
      "completed_at": null,
      "due_at": "2026-12-20T09:00:00+02:00",
      "due_date": "2026-12-20",
      "due_time": "09:00",
      "timezone": "Asia/Jerusalem",
      "due_interpretation": {
        "source": "due_date",
        "raw_stored_due_date": "2026-12-20T07:00:00.000Z",
        "analysis_target_at": null,
        "analysis_notify_at": null,
        "stored_utc": "2026-12-20T07:00:00.000Z",
        "zoned_iso": "2026-12-20T09:00:00+02:00",
        "timezone": "Asia/Jerusalem",
        "utc_offset": "+02:00"
      },
      "recurrence": {
        "rule": "weekdays",
        "weekdays_definition": "Sun-Thu (Israel)",
        "next_due_at": "2026-12-21T09:00:00+02:00",
        "occurrence_date": "2026-12-20",
        "is_recurring_instance": true
      },
      "reminder": {
        "active": true,
        "when": "2026-12-20T09:00:00+02:00",
        "disabled": false,
        "sent": false
      },
      "created_at": "2026-12-01T08:00:00.000Z",
      "updated_at": "2026-12-19T08:00:00.000Z",
      "google_calendar_event_id": null
    }
  ]
}
```

- `count` always equals `items.length`.
- `title`, `content`, `tags`, and `checklist` are returned verbatim without rewording or tag inference.
- `column` maps directly from stored fields: `status = "inbox"` → `"notebook"`, `is_actionable = true` → `"tasks"`, `is_actionable = false` → `"knowledge"`.

---

## How Due Times & Recurrence Work (and the 01:00 vs 09:00 Note)

1. **Storage:** `mindtasker_items.due_date` is stored in PostgreSQL as `timestamptz` (UTC instant). When `due_date` is null, BabiTk falls back to `metadata.analysis.target_at` or `metadata.analysis.notify_at`.
2. **Timezone & DST (`Asia/Jerusalem`):** This API formats `due_at` with the exact explicit offset for the requested `timezone` (`+02:00` in Israel winter / IST, `+03:00` in Israel summer / IDT), and exposes `due_interpretation` containing both the raw stored UTC timestamp (`raw_stored_due_date`, `stored_utc`) and its resolved local representation (`zoned_iso`, `utc_offset`).
3. **Why BabiTk's web calendar UI sometimes displayed `01:00` when `due_date` & Google Calendar showed `09:00`:**
   - BabiTk's web calendar helper (`applyTextClockToIso` in `shared/ingest/hebrewDates.ts`) checks whether the stored due time is the default `09:00` in `Asia/Jerusalem`; if the item's title/content contains a pattern parsed as a concrete clock time, the web calendar view overrides the display time to that parsed clock while the database `due_date` and Google Calendar event remain `09:00`.
   - This API **never hides or rewrites** the stored timestamp: it returns the exact stored `due_date` / `analysis.target_at` / `analysis.notify_at` in `due_interpretation` alongside `due_at`, `due_date`, and `due_time`.
4. **Recurring tasks:**
   - Recurrence is stored in `metadata.reminder_recurrence` (`"daily" | "weekly" | "monthly" | "weekdays"`).
   - `"weekdays"` follows the Israeli workweek: **Sunday through Thursday** (Sun–Thu).
   - When a recurring reminder fires, BabiTk advances `due_date` to the next occurrence (`next_due_at`). On `GET /v1/items?date=YYYY-MM-DD`, the server expands recurring items for the requested `date` while keeping the stored local wall-clock time (DST-aware) and marking `recurrence.is_recurring_instance = true`, `recurrence.occurrence_date = date`, and `recurrence.next_due_at` as the stored next due timestamp.

---

## Creating and Revoking Tokens (Web Settings)

1. Sign in to BabiTk Web (`https://erezbabayan.github.io/BabiTk/`).
2. Open **הגדרות (Settings)** → **🔑 גישת API (קריאה בלבד)**.
3. Enter a descriptive name (e.g. `סיכום בוקר Muse`), choose an optional expiry, and click **צור טוקן קריאה בלבד**.
4. Copy the generated `babitk_ro_...` token immediately — it is displayed **once** and cannot be retrieved again.
5. Paste the token into the consuming client's secure secret store (never in chat or git).
6. To revoke a token immediately, return to the same Settings screen and click **בטל טוקן מיידית**. Revoked tokens are rejected with `401` immediately.

---

## Migration & Deployment

Merging to `main` triggers `.github/workflows/deploy-supabase-functions.yml`, which automatically:
1. Applies `supabase/migrations/20261220160000_personal_access_tokens.sql` via `supabase db push --remote`.
2. Deploys `items-read-api` with `--no-verify-jwt` (matching `supabase/config.toml`) and the updated `account` function.

Manual CLI commands (if needed):

```bash
npx supabase db push --remote
npx supabase functions deploy items-read-api --project-ref ghibfuinantybqidwadj --import-map supabase/functions/deno.json --no-verify-jwt
npx supabase functions deploy account --project-ref ghibfuinantybqidwadj --import-map supabase/functions/deno.json
```

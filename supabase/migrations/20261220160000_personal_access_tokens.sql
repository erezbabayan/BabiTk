-- Personal Access Tokens (PAT) for the read-only BabiTk items API.
-- Plaintext tokens are shown once at creation time in Settings.
-- Only the SHA-256 hex digest and a short non-secret prefix are stored.
-- Direct table access is revoked from anon/authenticated; access is strictly via Edge Functions.

create table if not exists public.personal_access_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null,
  token_prefix text not null,
  token_hash text not null,
  scope text not null default 'read:items',
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  request_timestamps timestamptz[] not null default '{}',
  constraint personal_access_tokens_name_len check (char_length(btrim(name)) between 1 and 80),
  constraint personal_access_tokens_prefix_len check (char_length(btrim(token_prefix)) between 8 and 32),
  constraint personal_access_tokens_hash_sha256 check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint personal_access_tokens_scope_read_only check (scope = 'read:items')
);

comment on table public.personal_access_tokens is
  'Read-only Personal Access Tokens for items-read-api. Only SHA-256 hex token_hash is stored; never plaintext.';
comment on column public.personal_access_tokens.token_prefix is
  'Non-secret prefix (e.g. babitk_ro_xxxx) displayed in Settings to identify the token.';
comment on column public.personal_access_tokens.token_hash is
  'SHA-256 hex digest of the plaintext bearer token. Never store or return plaintext after creation.';
comment on column public.personal_access_tokens.scope is
  'Permission scope; strictly constrained to read:items.';
comment on column public.personal_access_tokens.request_timestamps is
  'Recent API request timestamps used for sliding-window per-token rate limiting.';

create unique index if not exists personal_access_tokens_token_hash_uidx
  on public.personal_access_tokens (token_hash);

create index if not exists personal_access_tokens_user_created_idx
  on public.personal_access_tokens (user_id, created_at desc);

alter table public.personal_access_tokens enable row level security;

revoke all on table public.personal_access_tokens from anon, authenticated;

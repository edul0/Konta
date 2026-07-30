create extension if not exists pgcrypto;

create type transaction_direction as enum ('income', 'expense');
create type transaction_source as enum ('manual', 'whatsapp', 'open_finance', 'system');
create type consent_kind as enum ('open_finance', 'whatsapp', 'ai_processing', 'corporate_analytics');

create table profiles (
  user_id uuid primary key,
  email_hash text not null,
  display_name text check (char_length(display_name) between 1 and 120),
  whatsapp_phone_masked text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table financial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  provider_account_ref_hash text,
  institution_name text not null,
  account_label text not null,
  account_type text not null,
  currency char(3) not null default 'BRL',
  current_balance numeric(18,2),
  balance_updated_at timestamptz,
  connection_status text not null default 'demo',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider_account_ref_hash)
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  account_id uuid references financial_accounts(id) on delete set null,
  external_ref_hash text,
  direction transaction_direction not null,
  source transaction_source not null default 'manual',
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'BRL',
  description text not null,
  category text,
  occurred_at timestamptz not null,
  pending boolean not null default false,
  metadata_redacted jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, external_ref_hash)
);

create table financial_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  target_amount numeric(18,2) not null check (target_amount > 0),
  current_amount numeric(18,2) not null default 0 check (current_amount >= 0),
  currency char(3) not null default 'BRL',
  target_date date,
  status text not null default 'active' check (status in ('active','completed','paused','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table user_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  kind consent_kind not null,
  purpose text not null,
  scopes text[] not null default '{}',
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  policy_version text not null,
  evidence_hash text not null
);

create table whatsapp_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  phone_hash text not null unique,
  phone_masked text not null,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  channel text not null check (channel in ('app','whatsapp')),
  created_at timestamptz not null default now(),
  last_message_at timestamptz
);

create table ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(user_id) on delete cascade,
  conversation_id uuid not null references ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content_redacted text not null,
  intent text,
  data_scope text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(user_id) on delete set null,
  actor_type text not null check (actor_type in ('user','ai','system','corporate')),
  actor_id_hash text,
  action text not null,
  resource_type text not null,
  resource_id text,
  purpose text not null,
  fields_accessed text[] not null default '{}',
  request_id uuid not null default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  metadata_redacted jsonb not null default '{}'::jsonb
);

create index transactions_user_occurred_idx on transactions (user_id, occurred_at desc);
create index transactions_user_category_idx on transactions (user_id, category, occurred_at desc);
create index goals_user_status_idx on financial_goals (user_id, status);
create index consents_user_kind_idx on user_consents (user_id, kind, granted_at desc);
create index messages_conversation_created_idx on ai_messages (conversation_id, created_at);
create index audit_user_occurred_idx on audit_events (user_id, occurred_at desc);

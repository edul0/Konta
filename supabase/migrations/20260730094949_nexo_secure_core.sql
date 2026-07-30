-- Nexo secure financial core.
-- Client applications use only a publishable key. Privileged writes from
-- WhatsApp, Open Finance and AI must happen in trusted server-side functions.

create extension if not exists pgcrypto;

create type public.transaction_direction as enum ('income', 'expense');
create type public.transaction_source as enum ('manual', 'whatsapp', 'open_finance', 'system');
create type public.consent_kind as enum ('open_finance', 'whatsapp', 'ai_processing', 'corporate_analytics');

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 120),
  whatsapp_phone_masked text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_account_ref text,
  institution_name text not null,
  account_label text not null,
  account_type text not null,
  currency char(3) not null default 'BRL',
  current_balance numeric(18,2),
  balance_updated_at timestamptz,
  connection_status text not null default 'demo',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider_account_ref)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.financial_accounts(id) on delete set null,
  external_ref text,
  direction public.transaction_direction not null,
  source public.transaction_source not null default 'manual',
  amount numeric(18,2) not null check (amount > 0),
  currency char(3) not null default 'BRL',
  description text not null,
  category text,
  occurred_at timestamptz not null,
  pending boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, external_ref)
);

create table public.financial_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  target_amount numeric(18,2) not null check (target_amount > 0),
  current_amount numeric(18,2) not null default 0 check (current_amount >= 0),
  currency char(3) not null default 'BRL',
  target_date date,
  status text not null default 'active' check (status in ('active', 'completed', 'paused', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind public.consent_kind not null,
  purpose text not null,
  scopes text[] not null default '{}',
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  policy_version text not null,
  evidence_hash text not null,
  created_at timestamptz not null default now()
);

create table public.whatsapp_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone_hash text not null unique,
  phone_masked text not null,
  verified_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('app', 'whatsapp')),
  created_at timestamptz not null default now(),
  last_message_at timestamptz
);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content_redacted text not null,
  intent text,
  data_scope text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  actor_type text not null check (actor_type in ('user', 'ai', 'system', 'corporate')),
  actor_id text,
  action text not null,
  resource_type text not null,
  resource_id text,
  purpose text not null,
  fields_accessed text[] not null default '{}',
  request_id uuid not null default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  metadata_redacted jsonb not null default '{}'::jsonb
);

create index transactions_user_occurred_idx on public.transactions (user_id, occurred_at desc);
create index transactions_user_category_idx on public.transactions (user_id, category, occurred_at desc);
create index goals_user_status_idx on public.financial_goals (user_id, status);
create index consents_user_kind_idx on public.user_consents (user_id, kind, granted_at desc);
create index messages_conversation_created_idx on public.ai_messages (conversation_id, created_at);
create index audit_user_occurred_idx on public.audit_events (user_id, occurred_at desc);

alter table public.profiles enable row level security;
alter table public.financial_accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.financial_goals enable row level security;
alter table public.user_consents enable row level security;
alter table public.whatsapp_links enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.audit_events enable row level security;

create policy profiles_select_own on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy profiles_insert_own on public.profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy profiles_update_own on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy accounts_select_own on public.financial_accounts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy transactions_select_own on public.transactions for select to authenticated
  using ((select auth.uid()) = user_id);

create policy goals_select_own on public.financial_goals for select to authenticated
  using ((select auth.uid()) = user_id);
create policy goals_insert_own on public.financial_goals for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy goals_update_own on public.financial_goals for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy goals_delete_own on public.financial_goals for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy consents_select_own on public.user_consents for select to authenticated
  using ((select auth.uid()) = user_id);
create policy whatsapp_links_select_own on public.whatsapp_links for select to authenticated
  using ((select auth.uid()) = user_id);
create policy conversations_select_own on public.ai_conversations for select to authenticated
  using ((select auth.uid()) = user_id);
create policy messages_select_own on public.ai_messages for select to authenticated
  using ((select auth.uid()) = user_id);
create policy audit_select_own on public.audit_events for select to authenticated
  using ((select auth.uid()) = user_id);

grant usage on schema public to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select on public.financial_accounts, public.transactions, public.user_consents,
  public.whatsapp_links, public.ai_conversations, public.ai_messages, public.audit_events to authenticated;
grant select, insert, update, delete on public.financial_goals to authenticated;
revoke all on all tables in schema public from anon;

alter publication supabase_realtime add table public.financial_accounts;
alter publication supabase_realtime add table public.transactions;
alter publication supabase_realtime add table public.financial_goals;
alter publication supabase_realtime add table public.ai_messages;

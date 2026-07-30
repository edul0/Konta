create table public.open_finance_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'belvo' check (provider in ('belvo')),
  provider_link_ref text,
  institution_name text,
  status text not null default 'pending'
    check (status in ('pending', 'connecting', 'syncing', 'active', 'expired', 'revoked', 'error')),
  consent_scopes text[] not null default array['ACCOUNTS', 'TRANSACTIONS'],
  consent_expires_at timestamptz,
  last_synced_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_link_ref)
);

create index open_finance_connections_user_status_idx
  on public.open_finance_connections (user_id, status);

alter table public.open_finance_connections enable row level security;

create policy "Users read their Open Finance connections"
  on public.open_finance_connections
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users remove their Open Finance connections"
  on public.open_finance_connections
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, delete on public.open_finance_connections to authenticated;

create table public.recurring_obligations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.financial_accounts(id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  category text,
  amount numeric(18,2) not null check (amount > 0),
  frequency text not null check (frequency in ('weekly', 'monthly', 'yearly', 'installment')),
  next_due_date date not null,
  remaining_installments integer check (remaining_installments is null or remaining_installments >= 0),
  source text not null default 'detected' check (source in ('manual', 'detected', 'open_finance')),
  status text not null default 'active' check (status in ('active', 'paused', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index recurring_obligations_user_due_idx
  on public.recurring_obligations (user_id, next_due_date)
  where status = 'active';
create index recurring_obligations_account_id_idx
  on public.recurring_obligations (account_id);

create index if not exists transactions_account_id_idx
  on public.transactions (account_id);
create index if not exists ai_conversations_user_id_idx
  on public.ai_conversations (user_id);
create index if not exists ai_messages_user_id_idx
  on public.ai_messages (user_id);
create index if not exists whatsapp_links_user_id_idx
  on public.whatsapp_links (user_id);

alter table public.recurring_obligations enable row level security;

create policy "Users read their recurring obligations"
  on public.recurring_obligations
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users create their recurring obligations"
  on public.recurring_obligations
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update their recurring obligations"
  on public.recurring_obligations
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete their recurring obligations"
  on public.recurring_obligations
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.recurring_obligations to authenticated;

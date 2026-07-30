create table public.bank_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.financial_accounts(id) on delete set null,
  file_type text not null check (file_type in ('csv', 'ofx')),
  file_fingerprint text not null,
  imported_rows integer not null default 0 check (imported_rows >= 0),
  skipped_rows integer not null default 0 check (skipped_rows >= 0),
  imported_at timestamptz not null default now(),
  unique (user_id, file_fingerprint)
);

create index bank_imports_user_imported_idx
  on public.bank_imports (user_id, imported_at desc);
create index bank_imports_account_id_idx
  on public.bank_imports (account_id);

alter table public.bank_imports enable row level security;
create policy "Users read their bank imports" on public.bank_imports
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users create their bank imports" on public.bank_imports
  for insert to authenticated with check ((select auth.uid()) = user_id);
grant select, insert on public.bank_imports to authenticated;

create unique index transactions_user_external_ref_unique
  on public.transactions (user_id, external_ref)
  where external_ref is not null;

create table public.installment_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  category text,
  total_amount numeric(18,2) not null check (total_amount > 0),
  total_installments smallint not null check (total_installments between 2 and 240),
  first_due_date date not null,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index installment_plans_user_status_idx
  on public.installment_plans (user_id, status);

alter table public.installment_plans enable row level security;
create policy "Users read their installment plans" on public.installment_plans
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users create their installment plans" on public.installment_plans
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their installment plans" on public.installment_plans
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their installment plans" on public.installment_plans
  for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.installment_plans to authenticated;

create table public.installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid not null references public.installment_plans(id) on delete cascade,
  installment_number smallint not null check (installment_number > 0),
  due_date date not null,
  amount numeric(18,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'overdue', 'cancelled')),
  paid_at timestamptz,
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_id, installment_number)
);

create index installments_user_due_idx on public.installments (user_id, due_date);
create index installments_plan_id_idx on public.installments (plan_id);
create index installments_transaction_id_idx on public.installments (transaction_id);

alter table public.installments enable row level security;
create policy "Users read their installments" on public.installments
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users create their installments" on public.installments
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.installment_plans plan
      where plan.id = plan_id and plan.user_id = (select auth.uid())
    )
  );
create policy "Users update their installments" on public.installments
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users delete their installments" on public.installments
  for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.installments to authenticated;

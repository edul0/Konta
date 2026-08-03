create table if not exists public.monthly_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null check (date_trunc('month', month)::date = month),
  category text not null check (char_length(trim(category)) between 1 and 80),
  limit_amount numeric(18,2) not null check (limit_amount > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month, category)
);

create index if not exists monthly_budgets_user_month_idx
  on public.monthly_budgets (user_id, month);

alter table public.monthly_budgets enable row level security;

create policy "Users read their monthly budgets"
  on public.monthly_budgets for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users create their monthly budgets"
  on public.monthly_budgets for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update their monthly budgets"
  on public.monthly_budgets for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete their monthly budgets"
  on public.monthly_budgets for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.monthly_budgets to authenticated;

alter publication supabase_realtime add table public.monthly_budgets;

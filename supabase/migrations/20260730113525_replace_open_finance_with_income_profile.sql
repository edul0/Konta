drop table if exists public.open_finance_connections;

create table public.income_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  employment_type text not null default 'clt'
    check (employment_type in ('clt', 'pj', 'autonomous', 'public_servant', 'other')),
  gross_salary numeric(18,2) not null default 0 check (gross_salary >= 0),
  net_salary numeric(18,2) not null default 0 check (net_salary >= 0),
  payday smallint not null default 5 check (payday between 1 and 31),
  workdays_per_month smallint not null default 22 check (workdays_per_month between 0 and 31),
  onsite_days_per_month smallint not null default 22 check (onsite_days_per_month between 0 and 31),
  outbound_fare numeric(10,2) not null default 0 check (outbound_fare >= 0),
  return_fare numeric(10,2) not null default 0 check (return_fare >= 0),
  meal_benefit_daily numeric(10,2) not null default 0 check (meal_benefit_daily >= 0),
  food_benefit_monthly numeric(10,2) not null default 0 check (food_benefit_monthly >= 0),
  other_benefits_monthly numeric(10,2) not null default 0 check (other_benefits_monthly >= 0),
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.income_profiles enable row level security;

create policy "Users read their income profile"
  on public.income_profiles
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users create their income profile"
  on public.income_profiles
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update their income profile"
  on public.income_profiles
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete their income profile"
  on public.income_profiles
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.income_profiles to authenticated;

alter table public.transactions
  add column if not exists status text not null default 'settled'
    check (status in ('pending', 'settled', 'cancelled')),
  add column if not exists movement_type text not null default 'regular'
    check (movement_type in ('regular', 'transfer', 'card_payment', 'adjustment')),
  add column if not exists transfer_group_id uuid;

update public.transactions
set status = case when pending then 'pending' else 'settled' end
where status = 'settled' and pending;

create index if not exists transactions_user_status_occurred_idx
  on public.transactions (user_id, status, occurred_at desc);
create index if not exists transactions_transfer_group_idx
  on public.transactions (transfer_group_id)
  where transfer_group_id is not null;

alter table public.financial_accounts
  add column if not exists credit_limit numeric(18,2)
    check (credit_limit is null or credit_limit >= 0),
  add column if not exists statement_closing_day smallint
    check (statement_closing_day is null or statement_closing_day between 1 and 31),
  add column if not exists statement_due_day smallint
    check (statement_due_day is null or statement_due_day between 1 and 31);

create table if not exists public.account_reconciliations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.financial_accounts(id) on delete cascade,
  previous_balance numeric(18,2) not null,
  informed_balance numeric(18,2) not null,
  difference numeric(18,2) not null,
  reconciled_at timestamptz not null default now(),
  note text check (note is null or char_length(note) <= 240)
);

create index if not exists account_reconciliations_user_date_idx
  on public.account_reconciliations (user_id, reconciled_at desc);
create index if not exists account_reconciliations_account_idx
  on public.account_reconciliations (account_id, reconciled_at desc);

alter table public.account_reconciliations enable row level security;

create policy "Users read their account reconciliations"
  on public.account_reconciliations for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users create their account reconciliations"
  on public.account_reconciliations for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.financial_accounts account
      where account.id = account_id and account.user_id = (select auth.uid())
    )
  );

grant select, insert on public.account_reconciliations to authenticated;

create or replace function public.create_account_transfer(
  p_from_account_id uuid,
  p_to_account_id uuid,
  p_amount numeric,
  p_description text default 'Transferência entre contas',
  p_occurred_at timestamptz default now()
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_group_id uuid := gen_random_uuid();
  v_description text := left(coalesce(nullif(trim(p_description), ''), 'Transferência entre contas'), 240);
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if p_from_account_id = p_to_account_id then raise exception 'accounts must be different'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be greater than zero'; end if;
  if not exists (select 1 from public.financial_accounts where id = p_from_account_id and user_id = v_user_id) then
    raise exception 'source account not found';
  end if;
  if not exists (select 1 from public.financial_accounts where id = p_to_account_id and user_id = v_user_id) then
    raise exception 'destination account not found';
  end if;

  insert into public.transactions (
    user_id, account_id, direction, source, amount, description, category,
    occurred_at, pending, status, movement_type, transfer_group_id, metadata
  ) values
  (v_user_id, p_from_account_id, 'expense', 'system', p_amount, v_description,
   'Transferência', p_occurred_at, false, 'settled', 'transfer', v_group_id,
   jsonb_build_object('registered_via', 'account_transfer', 'counterparty_account_id', p_to_account_id)),
  (v_user_id, p_to_account_id, 'income', 'system', p_amount, v_description,
   'Transferência', p_occurred_at, false, 'settled', 'transfer', v_group_id,
   jsonb_build_object('registered_via', 'account_transfer', 'counterparty_account_id', p_from_account_id));

  return v_group_id;
end;
$$;

revoke all on function public.create_account_transfer(uuid, uuid, numeric, text, timestamptz) from public, anon;
grant execute on function public.create_account_transfer(uuid, uuid, numeric, text, timestamptz) to authenticated;

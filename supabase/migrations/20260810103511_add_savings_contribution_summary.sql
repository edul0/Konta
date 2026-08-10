create index if not exists transactions_savings_contributions_idx
  on public.transactions (user_id, account_id, occurred_at desc)
  where direction = 'income' and status = 'settled' and not pending;

create or replace function public.get_savings_contribution_summary()
returns table(
  account_id uuid,
  total_contributed numeric,
  contribution_count bigint,
  last_contribution_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    account.id as account_id,
    coalesce(sum(transaction.amount), 0)::numeric as total_contributed,
    count(transaction.id)::bigint as contribution_count,
    max(transaction.occurred_at) as last_contribution_at
  from public.financial_accounts account
  left join public.transactions transaction
    on transaction.account_id = account.id
    and transaction.user_id = account.user_id
    and transaction.direction = 'income'
    and transaction.status = 'settled'
    and not transaction.pending
    and lower(coalesce(transaction.category, '')) not in (
      'poupança', 'poupanca', 'rendimento', 'rendimentos', 'juros'
    )
    and lower(coalesce(transaction.description, '')) !~
      '(rendimento|rentabilidade|juros|correção|correcao)'
  where account.user_id = (select auth.uid())
    and account.account_type in ('savings', 'investment')
  group by account.id;
$$;

revoke all on function public.get_savings_contribution_summary() from public, anon;
grant execute on function public.get_savings_contribution_summary() to authenticated;

create policy "Users delete their account reconciliations"
  on public.account_reconciliations for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users delete their bank imports"
  on public.bank_imports for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users delete their AI messages"
  on public.ai_messages for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users delete their AI conversations"
  on public.ai_conversations for delete to authenticated
  using ((select auth.uid()) = user_id);

grant delete on public.account_reconciliations to authenticated;
grant delete on public.bank_imports to authenticated;
grant delete on public.ai_messages to authenticated;
grant delete on public.ai_conversations to authenticated;

create or replace function public.clear_user_financial_data(p_confirmation text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_count integer;
  v_total integer := 0;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if p_confirmation is distinct from 'LIMPAR' then raise exception 'invalid confirmation'; end if;

  delete from public.ai_messages where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.ai_conversations where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.installments where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.installment_plans where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.account_reconciliations where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.bank_imports where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.recurring_obligations where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.monthly_budgets where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.financial_goals where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.transactions where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.financial_accounts where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;
  delete from public.income_profiles where user_id = v_user_id;
  get diagnostics v_count = row_count; v_total := v_total + v_count;

  return v_total;
end;
$$;

revoke all on function public.clear_user_financial_data(text) from public, anon;
grant execute on function public.clear_user_financial_data(text) to authenticated;

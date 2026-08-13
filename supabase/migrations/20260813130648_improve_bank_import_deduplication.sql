create or replace function public.import_bank_transactions_without_duplicates(
  p_account_id uuid,
  p_transactions jsonb
)
returns table(imported_rows integer, skipped_rows integer)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_total integer;
  v_inserted integer;
begin
  if v_user_id is null then raise exception 'authentication required'; end if;
  if jsonb_typeof(p_transactions) is distinct from 'array' then raise exception 'transactions must be an array'; end if;
  v_total := jsonb_array_length(p_transactions);
  if v_total < 1 or v_total > 5000 then raise exception 'invalid transaction count'; end if;
  if not exists (
    select 1 from public.financial_accounts account
    where account.id = p_account_id and account.user_id = v_user_id
  ) then raise exception 'account not found'; end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_transactions) as item(
      direction text, amount numeric, description text, category text,
      occurred_at timestamptz, external_ref text, duplicate_ordinal integer, metadata jsonb
    )
    where item.direction not in ('income', 'expense')
       or item.amount is null or item.amount <= 0
       or nullif(btrim(item.description), '') is null
       or item.occurred_at is null
       or item.external_ref not like 'bank:v2:%'
       or item.duplicate_ordinal is null or item.duplicate_ordinal < 1
  ) then raise exception 'invalid transaction payload'; end if;

  with incoming as (
    select item.*
    from jsonb_to_recordset(p_transactions) as item(
      direction text, amount numeric, description text, category text,
      occurred_at timestamptz, external_ref text, duplicate_ordinal integer, metadata jsonb
    )
  ), eligible as (
    select item.*
    from incoming item
    where (
      select count(*)
      from public.transactions existing
      where existing.user_id = v_user_id
        and existing.account_id = p_account_id
        and (
          existing.metadata->>'registered_via' = 'bank_import'
          or existing.external_ref like 'bank:v2:%'
          or existing.external_ref like 'import:%'
        )
        and existing.direction::text = item.direction
        and existing.amount = item.amount
        and existing.occurred_at::date = item.occurred_at::date
        and (
          nullif(existing.metadata->>'bank_transaction_id', '') = nullif(item.metadata->>'bank_transaction_id', '')
          or lower(regexp_replace(
            translate(btrim(existing.description), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'),
            '(pix|ted|doc|transferencia|pagamento|recebido|enviado|[^a-zA-Z0-9])+', ' ', 'g'
          )) = lower(regexp_replace(
            translate(btrim(item.description), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc'),
            '(pix|ted|doc|transferencia|pagamento|recebido|enviado|[^a-zA-Z0-9])+', ' ', 'g'
          ))
        )
    ) < item.duplicate_ordinal
  ), inserted as (
    insert into public.transactions (
      user_id, account_id, direction, amount, description, category,
      occurred_at, pending, source, external_ref, metadata
    )
    select
      v_user_id, p_account_id, item.direction::public.transaction_direction, item.amount,
      left(item.description, 240), left(coalesce(item.category, 'Importado'), 120),
      item.occurred_at, false, 'manual', item.external_ref,
      coalesce(item.metadata, '{}'::jsonb)
    from eligible item
    on conflict (user_id, external_ref) where external_ref is not null do nothing
    returning 1
  )
  select count(*)::integer into v_inserted from inserted;

  return query select v_inserted, v_total - v_inserted;
end;
$$;

revoke all on function public.import_bank_transactions_without_duplicates(uuid, jsonb) from public, anon;
grant execute on function public.import_bank_transactions_without_duplicates(uuid, jsonb) to authenticated;

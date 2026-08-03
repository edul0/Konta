alter table public.profiles
  add column if not exists mfa_required boolean not null default false;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.mfa_required_for_current_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select profile.mfa_required
    from public.profiles as profile
    where profile.user_id = (select auth.uid())
  ), false);
$$;

revoke all on function private.mfa_required_for_current_user() from public, anon;
grant execute on function private.mfa_required_for_current_user() to authenticated;

do $$
declare
  target_table text;
begin
  for target_table in
    select distinct column_table.table_name
    from information_schema.columns as column_table
    where column_table.table_schema = 'public'
      and column_table.column_name = 'user_id'
      and column_table.table_name <> 'ai_request_events'
  loop
    execute format('drop policy if exists %I on public.%I', 'Require MFA when enabled', target_table);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using ((not private.mfa_required_for_current_user()) or ((select auth.jwt() ->> ''aal'') = ''aal2'')) with check ((not private.mfa_required_for_current_user()) or ((select auth.jwt() ->> ''aal'') = ''aal2''))',
      'Require MFA when enabled',
      target_table
    );
  end loop;
end
$$;

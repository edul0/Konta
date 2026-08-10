create or replace function private.record_legal_acceptance_on_signup()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  terms_version text := new.raw_user_meta_data ->> 'accepted_terms_version';
  privacy_version text := new.raw_user_meta_data ->> 'accepted_privacy_version';
  acceptance_source text := new.raw_user_meta_data ->> 'legal_acceptance_source';
begin
  if terms_version is not null and privacy_version is not null
    and terms_version = privacy_version
    and acceptance_source in ('web', 'android', 'ios') then
    insert into public.legal_acceptances (
      user_id, terms_version, privacy_version, source, accepted_at
    ) values (
      new.id, terms_version, privacy_version, acceptance_source, now()
    ) on conflict (user_id, terms_version, privacy_version) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function private.record_legal_acceptance_on_signup() from public, anon, authenticated;

drop trigger if exists record_legal_acceptance_on_signup on auth.users;
create trigger record_legal_acceptance_on_signup
  after insert on auth.users
  for each row execute function private.record_legal_acceptance_on_signup();

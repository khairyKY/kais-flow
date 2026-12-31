-- Keep Chat's access to Journal and People off until the owner opts in.
-- The existing app_settings table grants and owner RLS cover these columns.
alter table public.app_settings
  add column if not exists chat_journal boolean not null default false,
  add column if not exists chat_people boolean not null default false;

alter table public.consents drop constraint if exists consents_document_check;
alter table public.consents add constraint consents_document_check
  check (document in ('terms', 'privacy', 'terms_notice', 'privacy_notice', 'sensitive'));

create or replace function public.record_signup_consents()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_terms text := new.raw_user_meta_data ->> 'terms_version';
  v_privacy text := new.raw_user_meta_data ->> 'privacy_version';
  v_sensitive text := new.raw_user_meta_data ->> 'sensitive_version';
begin
  if v_terms ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.consents (user_id, document, version) values (new.id, 'terms', v_terms);
  end if;
  if v_privacy ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.consents (user_id, document, version) values (new.id, 'privacy', v_privacy);
  end if;
  if v_sensitive ~ '^\d{4}-\d{2}-\d{2}$' then
    insert into public.consents (user_id, document, version) values (new.id, 'sensitive', v_sensitive);
  end if;
  return new;
exception when others then
  -- Consent recording must never block account creation.
  raise warning 'record_signup_consents: %', sqlerrm;
  return new;
end;
$$;
revoke execute on function public.record_signup_consents() from public, anon, authenticated;

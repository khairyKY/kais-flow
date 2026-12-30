alter table public.integrations rename to integrations_store;
drop policy integrations_all on public.integrations_store;
revoke all on public.integrations_store from public, anon, authenticated;
grant select, insert, update, delete on public.integrations_store to service_role;

-- Installed apps keep reading integrations and deleting their own GitHub connection there.
-- Edge functions use the renamed table. The view uses its owner's access to the table and
-- filters by the caller's user ID. Keep a single top-level FROM so deletes work on the view.
create view public.integrations with (security_barrier = true) as
select s.id, s.user_id, s.provider,
  coalesce((
    select jsonb_object_agg(key, s.data -> key)
    from unnest(array[
      'login', 'status', 'synced_at', 'repos', 'rules', 'calendars', 'chosen',
      'can_write', 'mirror', 'share_events', 'courses', 'skipped_courses', 'course_list_unavailable'
    ]) as allowed(key)
    where s.data -> key is not null
  ), '{}'::jsonb) as data,
  s.created_at, s.updated_at
from public.integrations_store s
where s.user_id = (select auth.uid());

revoke all on public.integrations from public, anon, authenticated, service_role;
grant select, delete on public.integrations to authenticated;

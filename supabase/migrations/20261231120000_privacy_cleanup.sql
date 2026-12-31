-- Keep the activity spine after a hard delete, without the item's words.
create function public.activity_without_text(p_payload jsonb, p_event text, p_keys text[])
returns jsonb language sql immutable set search_path = pg_catalog as $$
  select case
    when p_event = 'task.reminder_sent' then p_payload - p_keys #- '{notice,title}' #- '{notice,body}'
    when p_event = 'calendar_event.updated' and jsonb_typeof(p_payload->'changed') = 'array' then
      jsonb_set(p_payload - p_keys, '{changed}', coalesce((
        select jsonb_agg(value order by ordinality)
        from jsonb_array_elements(p_payload->'changed') with ordinality
        where (value #>> '{}' like 'title → "%') is not true
      ), '[]'::jsonb))
    else p_payload - p_keys
  end;
$$;
revoke execute on function public.activity_without_text(jsonb, text, text[]) from public, anon, authenticated;

create function public.scrub_deleted_activity()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  kind text := tg_argv[0];
  keys text[] := tg_argv[1]::text[];
  item_id text := old.id::text;
begin
  if not exists (select 1 from auth.users where id = old.user_id) then return null; end if;

  -- activity_log_entity_idx already leads with (entity_type, entity_id).
  update public.activity_log a set payload = public.activity_without_text(a.payload, a.event_type, keys)
  where a.entity_type = kind and a.entity_id = old.id
    and (a.user_id = old.user_id or (kind = 'task' and a.event_type = 'shared_task_done'))
    and jsonb_typeof(a.payload) = 'object'
    and (a.payload ?| keys or a.event_type in ('task.reminder_sent', 'calendar_event.updated'));

  if kind in ('task', 'inbox_item') then
    delete from public.embed_queue where entity_type = kind and entity_id = old.id and user_id = old.user_id;
  end if;

  case kind
    when 'task' then
      -- Work logged without a project can use the task as its lookup key.
      update public.activity_log set payload = payload - 'note'
      where user_id = old.user_id and entity_type = 'project' and entity_id = old.id
        and event_type in ('project.work_logged', 'project.work_edited') and payload ? 'note';
    when 'project' then
      update public.activity_log set payload = payload - 'project'
      where event_type = 'shared_task_done' and payload->>'project_id' = item_id and payload ? 'project';

      update public.activity_log set payload = payload #- '{notice,body}'
      where user_id = old.user_id and event_type = 'task.reminder_sent'
        and (payload->>'project_id' = item_id or (not (payload ? 'project_id') and not exists (
          select 1 from public.projects p where p.user_id = old.user_id and p.name = old.name
        ) and (
          payload #>> '{notice,body}' = old.name or
          right(payload #>> '{notice,body}', length(old.name) + 3) = ' · ' || old.name
        )));
    when 'people' then
      delete from public.activity_log where user_id = old.user_id and event_type like 'notify.%'
        and event_type <> 'notify.terms'
        and (payload->>'person_id' = item_id or payload->'person_ids' ? item_id);
    when 'interaction' then
      update public.activity_log set payload = payload - 'summary'
      where user_id = old.user_id and entity_type = 'people' and entity_id = old.person_id
        and event_type in ('people.interaction_logged', 'people.interaction_edited') and payload ? 'summary'
        and (payload->>'interaction_id' = item_id or
          (not (payload ? 'interaction_id') and payload->>'summary' = old.summary and not exists (
            select 1 from public.interactions i where i.user_id = old.user_id and i.person_id = old.person_id and i.summary = old.summary
          )));
    when 'time_entry' then
      update public.activity_log set payload = payload - 'note'
      where user_id = old.user_id and entity_type = 'project' and payload ? 'note'
        and (payload->>'time_entry_id' = item_id or (not (payload ? 'time_entry_id')
          and event_type = 'project.work_logged' and entity_id = coalesce(old.project_id, old.task_id)
          and payload->>'note' = old.note and payload->>'duration_min' = old.duration_min::text));
    when 'calendar_event' then
      update public.activity_log set payload = payload - array['title', 'body']
      where user_id = old.user_id and entity_type = 'notification' and event_type = 'notify.event_reminder'
        and (entity_id = old.id or payload->>'event_id' = item_id);
    when 'capture' then
      update public.activity_log set payload = payload - array['title', 'body']
      where user_id = old.user_id and event_type = 'notify.paper_ready' and payload->>'capture_id' = item_id;
    else null;
  end case;
  return null;
end;
$$;
revoke execute on function public.scrub_deleted_activity() from public, anon, authenticated;

-- Install the triggers and backfill the same table-backed keys. Ignore random and non-row keys.
do $$
declare
  item record;
begin
  for item in select * from (values
    ('tasks', 'task', '{title}'),
    ('projects', 'project', '{name,title,note,template,engagement_model}'),
    ('areas', 'area', '{name}'),
    ('domains', 'domain', '{name}'),
    ('calendar_events', 'calendar_event', '{title}'),
    ('routines', 'routine', '{name}'),
    ('people', 'people', '{name,summary}'),
    ('interactions', 'interaction', '{summary}'),
    ('time_entries', 'time_entry', '{note}'),
    ('books', 'book', '{title}'),
    ('notes', 'note', '{title}'),
    ('quotes', 'quote', '{author,source}'),
    ('inbox_items', 'inbox_item', '{}'),
    ('journal_entries', 'journal_entry', '{}'),
    ('commentary', 'commentary', '{}'),
    ('captures', 'capture', '{}')
  ) as config(table_name, entity_type, keys)
  loop
    execute format('create trigger scrub_deleted_activity after delete on public.%I
      for each row execute function public.scrub_deleted_activity(%L, %L)', item.table_name, item.entity_type, item.keys);
    if item.keys = '{}' then continue; end if;
    execute format($sql$
      update public.activity_log a set payload = public.activity_without_text(a.payload, a.event_type, $2)
      where a.entity_type = $1 and jsonb_typeof(a.payload) = 'object' and not (a.payload ? 'entity_key')
        and (a.payload ?| $2 or a.event_type in ('task.reminder_sent', 'calendar_event.updated'))
        and a.event_type <> 'project.work_logged' -- May use a task or a random id; use its time entry below.
        and not exists (select 1 from public.%I r where r.id = a.entity_id)
    $sql$, item.table_name) using item.entity_type, item.keys::text[];
  end loop;

  update public.activity_log a set payload = payload - 'summary'
  where entity_type = 'people' and event_type in ('people.interaction_logged', 'people.interaction_edited')
    and payload ? 'interaction_id' and payload ? 'summary' and not exists (
      select 1 from public.interactions i where i.person_id = a.entity_id and i.user_id = a.user_id
        and i.id::text = a.payload->>'interaction_id'
    );

  update public.activity_log a set payload = payload - 'note'
  where entity_type = 'project' and payload ? 'time_entry_id' and payload ? 'note' and not exists (
    select 1 from public.time_entries t where t.user_id = a.user_id and t.id::text = a.payload->>'time_entry_id'
  );

  -- Legacy work rows use a project, a task or a random key. Another event can confirm the key.
  update public.activity_log a set payload = payload - 'note'
  where entity_type = 'project' and event_type = 'project.work_logged' and payload ? 'note'
    and not (payload ? 'time_entry_id') and exists (
      select 1 from public.activity_log r where r.entity_id = a.entity_id and r.user_id = a.user_id
        and r.entity_type in ('project', 'task') and r.event_type not like 'project.work%'
        and not coalesce(r.payload ? 'entity_key', false)
    ) and not exists (select 1 from public.projects p where p.id = a.entity_id)
      and not exists (select 1 from public.tasks t where t.id = a.entity_id);

  update public.activity_log a set payload = payload - 'project'
  where event_type = 'shared_task_done' and payload ? 'project_id' and payload ? 'project' and not exists (
    select 1 from public.projects p where p.id::text = a.payload->>'project_id'
  );

  update public.activity_log a set payload = payload #- '{notice,body}'
  where event_type = 'task.reminder_sent' and payload->>'project_id' is not null and not exists (
    select 1 from public.projects p where p.user_id = a.user_id and p.id::text = a.payload->>'project_id'
  );

  update public.activity_log a set payload = payload - array['title', 'body']
  where entity_type = 'notification' and event_type = 'notify.event_reminder' and payload->>'event_id' = entity_id::text
    and (payload ? 'title' or payload ? 'body') and not exists (
      select 1 from public.calendar_events e where e.id = a.entity_id and e.user_id = a.user_id
    );

  delete from public.embed_queue q where
    (entity_type = 'task' and not exists (select 1 from public.tasks t where t.id = q.entity_id and t.user_id = q.user_id)) or
    (entity_type = 'inbox_item' and not exists (select 1 from public.inbox_items i where i.id = q.entity_id and i.user_id = q.user_id));
end;
$$;

select cron.unschedule('cron-history-prune') where exists (select 1 from cron.job where jobname = 'cron-history-prune');
select cron.schedule(
  'cron-history-prune', '15 3 * * *',
  $job$
    delete from cron.job_run_details where end_time < now() - interval '7 days';
    delete from public.embed_queue where (status = 'done' and created_at < now() - interval '1 day')
      or (status = 'error' and created_at < now() - interval '7 days');
    delete from public.activity_log where event_type like 'notify.%' and event_type <> 'notify.terms'
      and created_at < now() - interval '30 days';

    do $audit$
    begin
      delete from auth.audit_log_entries a where exists (
        select 1 from (values
          (a.payload->>'actor_id', true),
          (a.payload #>> '{traits,user_id}', false)
        ) as ids(raw_id, is_actor)
        cross join lateral (select case when pg_input_is_valid(raw_id, 'uuid') then raw_id::uuid end as id) parsed
        where parsed.id is not null and (not is_actor or parsed.id <> '00000000-0000-0000-0000-000000000000')
          and not exists (select 1 from auth.users u where u.id = parsed.id)
      );
    exception when undefined_table or insufficient_privilege then
      raise warning 'Could not prune auth audit entries: %', sqlstate;
    end;
    $audit$;
  $job$
);

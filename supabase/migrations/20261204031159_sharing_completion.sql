-- Finish the locked partner-sharing flows: scoped notices and masked widget extras.

create or replace function share_notice_emit_to(p_circle uuid, p_actor uuid, p_kind text, p_group text, p_detail jsonb, p_busy jsonb, p_ref uuid default null, p_skip_busy boolean default false) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; v_mode text; v_payload jsonb; v_id uuid; v_told int := 0; v_end timestamptz := now() + interval '5 minutes';
begin
  for r in
    select c.id as circle_id, m2.user_id as recipient, m2.notice_prefs as prefs, share_lower(g1.level, g2.level) as lvl
    from circle_members m1
    join circles c on c.id = m1.circle_id and (p_circle is null or c.id = p_circle) and (c.paused_until is null or c.paused_until <= now())
    join circle_members m2 on m2.circle_id = m1.circle_id and m2.user_id <> m1.user_id
    join share_grants g1 on g1.circle_id = c.id and g1.owner_id = p_actor and g1.viewer_id = m2.user_id
    join share_grants g2 on g2.circle_id = c.id and g2.owner_id = m2.user_id and g2.viewer_id = p_actor
    where m1.user_id = p_actor
  loop
    v_mode := r.prefs ->> p_kind;
    v_id := null;
    continue when v_mode is null or v_mode not in ('in_app', 'push');
    continue when p_skip_busy and r.lvl = 'busy';           -- something Busy-only wouldn't even show as a block
    v_payload := case when r.lvl = 'busy' and p_kind not in ('event', 'list') then p_busy else p_detail end;
    -- the same kind from the same person within the 5 minutes folds into one notice
    update share_notices set n = n + 1, payload = v_payload, refs = case when p_ref is null then refs else array_append(refs, p_ref) end
     where id = (select g.id from share_notices g
                  where g.recipient_id = r.recipient and g.circle_id = r.circle_id and g.kind = p_kind and g.group_key = p_group
                    and g.window_end > now() and g.pushed_at is null and g.dismissed_at is null
                  order by g.created_at desc limit 1)
    returning id into v_id;
    if v_id is null then
      insert into share_notices (circle_id, actor_id, recipient_id, kind, mode, group_key, payload, refs, window_end, release_at)
      values (r.circle_id, p_actor, r.recipient, p_kind, v_mode, p_group, v_payload, case when p_ref is null then '{}' else array[p_ref] end, v_end, share_quiet_end(r.recipient, v_end));
    end if;
    v_told := v_told + 1;
  end loop;
  return v_told;
end $$;
create or replace function share_notice_emit(p_actor uuid, p_kind text, p_group text, p_detail jsonb, p_busy jsonb, p_ref uuid default null, p_skip_busy boolean default false) returns int
language sql security definer set search_path = public, pg_temp as $$
 select share_notice_emit_to(null, p_actor, p_kind, p_group, p_detail, p_busy, p_ref, p_skip_busy)
$$;
revoke all on function share_notice_emit_to(uuid,uuid,text,text,jsonb,jsonb,uuid,boolean), share_notice_emit(uuid,text,text,jsonb,jsonb,uuid,boolean) from public, anon, authenticated;

create or replace function share_notice_event() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then perform share_notice_retract(old.id); return null; end if;
  if tg_op = 'UPDATE' then
    if (new.private and not old.private) or (new.deleted_at is not null and old.deleted_at is null) then perform share_notice_retract(new.id); end if;
    return null;
  end if;
  if new.shared_id is not null or new.source <> 'native' or new.deleted_at is not null or new.private or new.ends_at < now() then return null; end if;
  if not exists (select 1 from circle_members m where m.user_id = new.user_id) then return null; end if;
  if exists (select 1 from tasks t where t.id = new.task_id and t.private) or exists (select 1 from calendar_events sr where sr.id = new.series_id and sr.private) then return null; end if;
  perform share_notice_emit(new.user_id, 'added', 'added',
    jsonb_build_object('verb', 'added', 'what', new.title, 'at', new.starts_at),
    jsonb_build_object('verb', 'added', 'what', 'something', 'at', new.starts_at), new.id, not coalesce(new.busy, true));
  return null;
end $$;

-- One notice for the initiating user's copy, never a replicated copy or an unrelated connection.
create or replace function share_event_notice() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := auth.uid(); e calendar_events; verb text;
begin
  if a is null then return null; end if;
  if tg_op = 'INSERT' then
    e := new;
    if e.shared_id is null or e.share_status <> 'invited' or e.shared_with <> a then return null; end if;
    verb := 'invited you to';
  else
    e := old;
    if e.shared_id is null or e.user_id <> a then return null; end if;
    if tg_op = 'DELETE' then
      if e.share_status <> 'invited' then return null; end if;
      verb := 'declined';
    elsif old.deleted_at is null and new.deleted_at is not null then
      verb := case when share_ctx() and new.shared_id is not null then 'deleted' else 'declined' end;
    elsif old.share_status = 'invited' and new.share_status = 'accepted' then verb := 'accepted';
    elsif not share_ctx() and (new.title,new.starts_at,new.ends_at,new.all_day) is distinct from (old.title,old.starts_at,old.ends_at,old.all_day) then
      e := new; verb := 'updated';
    else return null;
    end if;
  end if;
  perform share_notice_emit_to(e.shared_circle,a,'event','event:'||e.shared_id||':'||verb,
    jsonb_build_object('verb',verb,'what',e.title,'at',e.starts_at),
    jsonb_build_object('verb',verb,'what','something','at',e.starts_at),e.id);
  return null;
end $$;
revoke all on function share_event_notice() from public,anon,authenticated;
create trigger calendar_events_shared_activity after insert or update or delete on calendar_events for each row execute function share_event_notice();

create or replace function share_list_notice() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid := auth.uid(); c uuid; label text; verb text;
begin
  if a is null or new.project_id is null or new.private or new.deleted_at is not null then return null; end if;
  select shared_circle_id,name into c,label from projects where id=new.project_id;
  if c is null then return null; end if;
  if tg_op='INSERT' then verb := 'added';
  elsif old.project_id is distinct from new.project_id then verb := 'added';
  elsif new.status='done' and old.status<>'done' and new.done_by=a then verb := 'ticked';
  else return null;
  end if;
  perform share_notice_emit_to(c,a,'list','list:'||new.project_id||':'||verb,
    jsonb_build_object('verb',verb,'what','{n} on '||label),
    jsonb_build_object('verb',verb,'what','something'),new.id);
  return null;
end $$;
revoke all on function share_list_notice() from public,anon,authenticated;
create trigger tasks_shared_activity after insert or update on tasks for each row execute function share_list_notice();

create or replace function share_free_pair(p_partner uuid, p_from timestamptz, p_to timestamptz, p_viewer uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v uuid := p_viewer; v_circle uuid; v_paused timestamptz; zv text; zp text; v_free tstzmultirange; v_win jsonb;
begin
  if v is null or p_partner is null or p_partner = v or p_from is null or p_to is null then return jsonb_build_object('ok', false, 'error', 'none'); end if;
  select c.id, c.paused_until into v_circle, v_paused
  from circles c
  join share_grants g1 on g1.circle_id = c.id and g1.owner_id = p_partner and g1.viewer_id = v
  join share_grants g2 on g2.circle_id = c.id and g2.owner_id = v and g2.viewer_id = p_partner
  limit 1;
  if v_circle is null then return jsonb_build_object('ok', false, 'error', 'none'); end if;
  if v_paused is not null and v_paused > now() then return jsonb_build_object('ok', false, 'error', 'paused', 'paused_until', v_paused); end if;
  p_from := greatest(p_from, now());
  p_to := least(p_to, p_from + interval '14 days');
  zv := share_zone(v); zp := share_zone(p_partner);
  if p_to <= p_from then return jsonb_build_object('ok', true, 'zone', zv, 'partner_zone', zp, 'windows', '[]'::jsonb); end if;
  v_free := ((share_day_windows(zv, p_from, p_to) * share_day_windows(zp, p_from, p_to)) - share_busy(v, p_from, p_to) - share_busy(p_partner, p_from, p_to))
    * tstzmultirange(tstzrange(p_from, p_to));
  select coalesce(jsonb_agg(jsonb_build_object('starts_at', lower(r), 'ends_at', upper(r)) order by lower(r)), '[]'::jsonb) into v_win
  from unnest(v_free) r where upper(r) - lower(r) >= interval '1 hour';
  return jsonb_build_object('ok', true, 'zone', zv, 'partner_zone', zp, 'windows', v_win);
end $$;
revoke all on function share_free_pair(uuid,timestamptz,timestamptz,uuid) from public,anon,authenticated;
create or replace function share_widget_read(p_hash text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  l share_widget_links; v_circle uuid; v_paused timestamptz; v_level text; v_zone text; v_vzone text; v_today date; v_from timestamptz; v_to timestamptz; v_color text;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status', 'unauthorized'); end if;
  update share_widget_links set calls = case when calls_hour = date_trunc('hour', now()) then calls + 1 else 1 end,
    calls_hour = date_trunc('hour', now()), last_used_at = now()
  where token_hash = p_hash
  returning * into l;
  if l.id is null then return jsonb_build_object('status', 'unauthorized'); end if;
  if l.calls > 60 then return jsonb_build_object('status', 'rate_limited'); end if;  -- the count still commits
  if l.revoked_at is not null then return jsonb_build_object('status', 'revoked'); end if;

  select c.id, c.paused_until, share_lower(g1.level, g2.level) into v_circle, v_paused, v_level
  from circles c
  join share_grants g1 on g1.circle_id = c.id and g1.owner_id = l.owner_id and g1.viewer_id = l.user_id
  join share_grants g2 on g2.circle_id = c.id and g2.owner_id = l.user_id and g2.viewer_id = l.owner_id
  limit 1;
  if v_circle is null then
    update share_widget_links set revoked_at = now() where id = l.id;
    return jsonb_build_object('status', 'gone');
  end if;
  select m.color into v_color from circle_members m where m.circle_id = v_circle and m.user_id = l.user_id;

  select s.timezone into v_zone from app_settings s where s.user_id = l.owner_id;
  if v_zone is null or not exists (select 1 from pg_timezone_names n where n.name = v_zone) then v_zone := 'Africa/Cairo'; end if;
  select s.timezone into v_vzone from app_settings s where s.user_id = l.user_id;
  if v_vzone is null or not exists (select 1 from pg_timezone_names n where n.name = v_vzone) then v_vzone := 'Africa/Cairo'; end if;

  if v_paused is not null and v_paused > now() then
    return jsonb_build_object('status', 'paused', 'name', share_name(l.owner_id), 'paused_until', v_paused, 'zone', v_vzone, 'color', v_color);
  end if;

  v_today := (now() at time zone v_zone)::date;
  v_from := v_today::timestamp at time zone v_zone;
  v_to := (v_today + 2)::timestamp at time zone v_zone;
  return jsonb_build_object('status', 'ok', 'name', share_name(l.owner_id), 'level', v_level, 'zone', v_vzone, 'owner_zone', v_zone, 'color', v_color,
    'from', v_from, 'to', v_to, 'status_line', share_status_for_viewer(l.owner_id,l.user_id),
    'free_together', share_free_pair(l.owner_id,now(),((now() at time zone v_vzone)::date+1)::timestamp at time zone v_vzone,l.user_id)->'windows',
    'data', share_day_data(l.owner_id, v_level, v_from, v_to,l.user_id));
end $$;

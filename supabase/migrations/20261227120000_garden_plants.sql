-- One row per finished focus tree. Species are registered in the app.
create table garden_plants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  species text not null,
  outcome text not null check (outcome in ('grown', 'wilted')),
  minutes integer not null check (minutes >= 0),
  planted_at timestamptz not null,
  ended_at timestamptz not null,
  task_id uuid references tasks(id) on delete set null,
  area_id uuid references areas(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table garden_plants enable row level security;
create policy garden_plants_owner on garden_plants
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create trigger set_garden_plants_updated_at before update on garden_plants
  for each row execute function set_updated_at();

create index garden_plants_user_planted_idx on garden_plants (user_id, planted_at desc);
grant select, insert, update, delete on garden_plants to authenticated;
alter publication supabase_realtime add table garden_plants;

-- Reuse each time entry's id so a rerun cannot plant it twice.
insert into garden_plants (id, user_id, species, outcome, minutes, planted_at, ended_at, task_id, area_id)
select te.id, te.user_id,
       (array['olive','mint','jasmine'])[1 + ((row_number() over (partition by te.user_id order by te.started_at, te.id) - 1) % 3)::int],
       'grown', te.duration_min, te.started_at,
       coalesce(te.ended_at, te.started_at + make_interval(mins => te.duration_min)),
       te.task_id, t.area_id
from time_entries te
left join tasks t on t.id = te.task_id
where te.started_at >= timestamptz '2026-09-01 00:00 Africa/Cairo'
  and te.duration_min > 0
  and (te.note in ('Pomodoro round completed', 'Focused block (task completed)')
       or (te.note = 'Stopwatch session' and te.duration_min >= 10))
on conflict (id) do nothing;

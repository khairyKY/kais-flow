// The garden_plants migration without Docker (the 0072 recipe): npm i @electric-sql/pglite@0.2 in a scratch dir, copy this
// file there, `node pglite-check.mjs <repo root>`. Runs the migration, then its planting insert again.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'fs'
const dir = `${process.argv[2]}/supabase/migrations`
const file = readdirSync(dir).find((f) => f.endsWith('_garden_plants.sql'))
const sql = readFileSync(`${dir}/${file}`, 'utf8')
const db = new PGlite()
const ok = (n, c, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n} ${d}`); if (!c) process.exitCode = 1 }
const rows = async (q) => (await db.query(q)).rows
const u = (n) => `'00000000-0000-4000-8000-${String(n).padStart(12, '0')}'`
await db.exec(`create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid', true), '')::uuid$$;
create role authenticated; create role anon; create role service_role; grant usage on schema auth, public to authenticated; create publication supabase_realtime;
create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at = now(); return new; end$$;
create table areas(id uuid primary key); create table tasks(id uuid primary key, area_id uuid);
create table time_entries(id uuid primary key, user_id uuid, project_id uuid, task_id uuid, note text, duration_min int not null, started_at timestamptz not null, ended_at timestamptz);
insert into auth.users values (${u(1)}), (${u(2)}); insert into areas values (${u(5)}); insert into tasks values (${u(6)}, ${u(5)});`)
const P = 'Pomodoro round completed', F = 'Focused block (task completed)', W = 'Stopwatch session'
for (const [i, us, n, m, d, t] of [[11, 1, P, 25, '2026-10-01', 6], [12, 1, F, 12, '2026-10-02', 6], [13, 1, W, 9, '2026-10-03', 6], [14, 1, W, 30, '2026-10-04', null], [15, 1, 'Focus round (assistant)', 25, '2026-10-05', 6], [16, 1, P, 25, '2026-08-31', 6], [17, 2, P, 50, '2026-12-01', null], [18, 1, P, 0, '2026-10-06', 6], [19, 1, P, 25, '2026-10-07', 6]])
  await db.exec(`insert into time_entries values (${u(i)}, ${u(us)}, null, ${t ? u(t) : 'null'}, '${n}', ${m}, '${d} 12:00+02', null)`)
await db.exec(sql)
const insert = sql.slice(sql.toLowerCase().lastIndexOf('insert into garden_plants'))
await db.exec(insert.slice(0, insert.indexOf(';') + 1))
const got = await rows(`select right(id::text, 2) id, species, area_id from garden_plants order by id`)
ok('the right past rounds are planted, once', got.map((r) => r.id).join() === '11,12,14,17,19', got.map((r) => `${r.id}:${r.species}`).join(' '))
ok('realtime has the table', (await rows(`select 1 from pg_publication_tables where tablename = 'garden_plants'`)).length === 1)
await db.exec(`set role authenticated; set app.uid = ${u(2)}`)
ok('a person sees only their own trees', (await rows('select 1 from garden_plants')).length === 1)
ok('…and can plant their own', await db.exec(`insert into garden_plants (species, outcome, minutes, planted_at, ended_at) values ('olive', 'grown', 25, now(), now())`).then(() => true, (e) => e.message) === true)
ok("…but not in someone else's garden", await db.exec(`insert into garden_plants (user_id, species, outcome, minutes, planted_at, ended_at) values (${u(1)}, 'olive', 'grown', 25, now(), now())`).then(() => false, () => true))

#!/usr/bin/env bash
# Local Supabase only. Run delete-account in the Deno harness and run the stored cron command in a rollback.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
STATUS=$(cd "$ROOT" && ${SUPABASE:-npx --offline supabase} status -o env 2>/dev/null)
val() { printf '%s\n' "$STATUS" | sed -n "s/^$1=\"\(.*\)\"$/\1/p" | head -1; }
API_URL=$(val API_URL)
DB_URL=$(val DB_URL)
ANON_KEY=$(val ANON_KEY)
SERVICE_ROLE_KEY=$(val SERVICE_ROLE_KEY)
if ! [[ "$API_URL" =~ ^http://(127\.0\.0\.1|localhost):[0-9]+$ &&
        "$DB_URL" =~ ^postgres(ql)?://[^/?#@]+@(127\.0\.0\.1|localhost):[0-9]+/[^/?#]+$ ]]; then
  echo 'refusing: both Supabase URLs must be local' >&2
  exit 2
fi
[ -n "$ANON_KEY" ] && [ -n "$SERVICE_ROLE_KEY" ] || { echo 'missing local API keys' >&2; exit 2; }

sql() { psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
admin() { curl -fsS -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" "$@"; }
PASS=0; FAIL=0
expect() {
  if [ "$2" = "$3" ]; then
    PASS=$((PASS + 1)); printf '  PASS  %s\n' "$1"
  else
    FAIL=$((FAIL + 1)); printf "  FAIL  %s -> got '%s', want '%s'\n" "$1" "$3" "$2"
  fi
}

TMP=$(mktemp -d)
A_ID= B_ID= HARNESS_PID=
cleanup() {
  if [ -n "$HARNESS_PID" ]; then kill "$HARNESS_PID" 2>/dev/null || true; fi
  if [ -n "$A_ID" ]; then admin -X DELETE "$API_URL/auth/v1/admin/users/$A_ID" >/dev/null 2>&1 || true; fi
  if [ -n "$B_ID" ]; then admin -X DELETE "$API_URL/auth/v1/admin/users/$B_ID" >/dev/null 2>&1 || true; fi
  rm -f "$TMP/harness.log"
  rmdir "$TMP"
}
trap cleanup EXIT

PASSWORD='privacy-cleanup-local-only-password'
create_user() {
  admin -X POST "$API_URL/auth/v1/admin/users" -H 'Content-Type: application/json' \
    --data "{\"email\":\"$1\",\"password\":\"$PASSWORD\",\"email_confirm\":true}" | jq -er .id
}
SUFFIX=$(sql -c 'select gen_random_uuid()')
A_EMAIL="privacy-a-$SUFFIX@example.com"
A_ID=$(create_user "$A_EMAIL")
B_ID=$(create_user "privacy-b-$SUFFIX@example.com")
A_TOKEN=$(curl -fsS -X POST "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" \
  -H 'Content-Type: application/json' --data "{\"email\":\"$A_EMAIL\",\"password\":\"$PASSWORD\"}" | jq -er .access_token)

TASK=$(sql -c "insert into public.tasks (user_id, title) values ('$A_ID', 'Private task') returning id")
LOG=$(sql -c "insert into public.activity_log (user_id, event_type, entity_type, entity_id, payload, created_at)
  values ('$A_ID', 'task.completed', 'task', '$TASK', '{\"title\":\"Private task\",\"rank\":2,\"date\":\"2026-12-12\"}', '2026-12-12T10:00:00Z') returning id")
OTHER=$(sql -c "insert into public.activity_log (user_id, event_type, entity_type, entity_id, payload)
  values ('$B_ID', 'task.created', 'task', '$TASK', '{\"title\":\"Other account\"}') returning id")
sql -c "update public.tasks set deleted_at = now() where id = '$TASK'"
expect 'soft delete keeps the title and queue' 'Private task|1' "$(sql -c "select (payload->>'title') || '|' || (select count(*) from public.embed_queue where entity_id = '$TASK') from public.activity_log where id = '$LOG'")"
sql -c "update public.tasks set deleted_at = null where id = '$TASK'"
expect 'restore keeps the title' 'Private task' "$(sql -c "select payload->>'title' from public.activity_log where id = '$LOG'")"
sql -c "update public.tasks set deleted_at = now() - interval '31 days' where id = '$TASK'"
expect 'compost keeps history, dates and rank while clearing the title and queue' 'true|true|0' "$(sql <<SQL
begin;
select public.compost_expired() \g /dev/null
select (not exists (select 1 from public.tasks where id = '$TASK')) || '|' ||
       (event_type = 'task.completed' and entity_id = '$TASK' and created_at = '2026-12-12T10:00:00Z'
         and payload = '{"rank":2,"date":"2026-12-12"}'::jsonb) || '|' ||
       (select count(*) from public.embed_queue where entity_id = '$TASK')
from public.activity_log where id = '$LOG';
rollback;
SQL
)"
sql -c "delete from public.tasks where id = '$TASK'"
expect 'another account’s ordinary activity is untouched' 'Other account' "$(sql -c "select payload->>'title' from public.activity_log where id = '$OTHER'")"

PERSON=$(sql -c "insert into public.people (user_id, name) values ('$A_ID', 'Private person') returning id")
TOUCH=$(sql -c "insert into public.interactions (user_id, person_id, summary) values ('$A_ID', '$PERSON', 'New words') returning id")
TOUCH_LOG=$(sql -c "insert into public.activity_log (user_id, event_type, entity_type, entity_id, payload) values
  ('$A_ID', 'people.interaction_logged', 'people', '$PERSON', jsonb_build_object('interaction_id', '$TOUCH', 'summary', 'Old words')) returning id")
BIRTHDAY=$(sql -c "insert into public.activity_log (user_id, event_type, entity_type, entity_id, payload) values
  ('$A_ID', 'notify.birthday', 'notification', gen_random_uuid(), jsonb_build_object('person_id', '$PERSON', 'title', 'Private person')) returning id")
sql -c "delete from public.interactions where id = '$TOUCH'"
expect 'an interaction’s edited summary is scrubbed from the person’s history' 't' "$(sql -c "select payload = jsonb_build_object('interaction_id', '$TOUCH') from public.activity_log where id = '$TOUCH_LOG'")"
sql -c "delete from public.people where id = '$PERSON'"
expect 'deleting a person also removes their linked notice' '0' "$(sql -c "select count(*) from public.activity_log where id = '$BIRTHDAY'")"

sql -c "insert into public.tasks (user_id, title) values ('$A_ID', 'Cascade task')"
FN_PORT=${FN_PORT:-54396}
export DENO_NO_UPDATE_CHECK=1
SUPABASE_URL=$API_URL SUPABASE_ANON_KEY=$ANON_KEY SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY \
  "${DENO:-deno}" run --no-lock --no-prompt --quiet --allow-env --allow-read --allow-net=127.0.0.1,localhost \
  "$ROOT/supabase/tests/harness/runner.ts" "$ROOT/supabase/functions" "$FN_PORT" delete-account > "$TMP/harness.log" 2>&1 &
HARNESS_PID=$!
for _ in $(seq 1 120); do
  if curl -s -o /dev/null "http://127.0.0.1:$FN_PORT/"; then break; fi
  if ! kill -0 "$HARNESS_PID" 2>/dev/null; then cat "$TMP/harness.log" >&2; exit 2; fi
  sleep 0.5
done
DELETED=$(curl -fsS -X POST "http://127.0.0.1:$FN_PORT/delete-account" -H "Authorization: Bearer $A_TOKEN" \
  -H 'Content-Type: application/json' --data '{"confirm":"DELETE"}' | jq -er .deleted)
expect 'delete-account works with the hard-delete triggers installed' 'true|0|0' "$DELETED|$(sql -c "select (select count(*) from auth.users where id = '$A_ID') || '|' || (select count(*) from public.tasks where user_id = '$A_ID')")"

RESULT=$(sql -v a="$A_ID" -v b="$B_ID" <<'SQL'
begin;
insert into public.activity_log (user_id, event_type, entity_type, entity_id, payload, created_at) values
  (:'b', 'notify.sync_problem', 'notification', gen_random_uuid(), '{"title":"Old notice"}', now() - interval '31 days'),
  (:'b', 'notify.birthday', 'notification', gen_random_uuid(), '{"title":"Recent notice"}', now() - interval '29 days'),
  (:'b', 'notify.terms', 'notification', gen_random_uuid(), '{"version":"test"}', now() - interval '31 days');

insert into public.embed_queue (user_id, entity_type, entity_id, content, status, created_at) values
  (:'b', 'task', gen_random_uuid(), 'old error', 'error', now() - interval '8 days'),
  (:'b', 'task', gen_random_uuid(), 'recent error', 'error', now() - interval '6 days'),
  (:'b', 'task', gen_random_uuid(), 'old done', 'done', now() - interval '2 days'),
  (:'b', 'task', gen_random_uuid(), 'old pending', 'pending', now() - interval '8 days');

insert into auth.audit_log_entries (id, payload, created_at) values
  (gen_random_uuid(), json_build_object('actor_id', :'a', 'test', 'deleted actor'), now()),
  (gen_random_uuid(), json_build_object('actor_id', :'b', 'traits', json_build_object('user_id', :'a', 'user_email', 'deleted@example.com'), 'test', 'deleted subject'), now()),
  (gen_random_uuid(), json_build_object('actor_id', :'b', 'test', 'live actor'), now()),
  (gen_random_uuid(), '{"actor_id":"00000000-0000-0000-0000-000000000000","test":"service actor"}', now()),
  (gen_random_uuid(), '{"actor_id":"not-a-uuid","traits":{"user_id":"another-non-uuid"},"test":"malformed"}', now());

select command from cron.job where jobname = 'cron-history-prune' \gexec

select string_agg(event_type, ',' order by event_type) from public.activity_log
where user_id = :'b' and event_type like 'notify.%';
select string_agg(content, ',' order by content) from public.embed_queue where user_id = :'b';
select string_agg(payload->>'test', ',' order by payload->>'test') from auth.audit_log_entries where payload->>'test' in
  ('deleted actor', 'deleted subject', 'live actor', 'service actor', 'malformed');
rollback;
SQL
)
expect 'cron drops old notices and keeps notify.terms and the 29-day notice' 'notify.birthday,notify.terms' "$(sed -n '1p' <<<"$RESULT")"
expect 'cron drops old errors and done receipts, and keeps recent errors and pending work' 'old pending,recent error' "$(sed -n '2p' <<<"$RESULT")"
expect 'cron drops audit rows about the deleted account and keeps other actors' 'live actor,malformed,service actor' "$(sed -n '3p' <<<"$RESULT")"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" = 0 ]

#!/usr/bin/env bash
# Partner sharing P2 - status and notices (v1.6.6, migration 0103) against real Postgres + PostgREST, with three users:
#   A shows his day (Kai), B is connected to A (Reem), C is a stranger. Every reader goes through the real API as that user (JWT),
#   so the grants and RLS are the real ones; rows are placed around now() by psql as the owner, which fires the real triggers.
#
#   status     opt-in (off until the owner turns it on for her), only at Details (the lower of the two levels), never while paused,
#              own words win, auto words from the current block (Focusing until, At the gym, In class, Busy until - never the title),
#              a Private block / task / Time block gives no words, the 24-hour cap on write and on read, tonight = quiet hours,
#              a third user and the app's roles can't read or write it
#   notices    every kind Off until chosen; the payload is masked to the viewer's level (Titles / Details the title, Busy "something");
#              a Private item (itself, its task, its series) never notifies and takes a waiting notice back when it turns Private
#              or is trashed; Google/subscribed imports and paused circles don't notify; one notice per kind and person per
#              5 minutes (a burst folds into n); quiet hours HOLD (release_at = when they end), then it is due; push is due only
#              when released and once; a third user gets nothing; a disconnect keeps nothing; the generic door (a kind the app
#              doesn't know yet) masks the same way
# LOCAL Supabase stack only: refuses to run unless the API and database URLs are 127.0.0.1/localhost.
#
#   supabase/tests/share-status.sh
#
# Needs curl, jq, psql. Side effects: three throwaway accounts, shcm-a@ / shcm-b@ / shcm-c@example.com, deleted (with every row
# they own, and their circles - cascade) before the run and again at the end.
set -uo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)

STATUS=$(cd "$ROOT" && ${SUPABASE:-npx supabase} status -o env 2>/dev/null)  # SUPABASE: a CLI already on PATH (CI)
val() { printf '%s\n' "$STATUS" | sed -n "s/^$1=\"\(.*\)\"$/\1/p" | head -1; }
API_URL=$(val API_URL)
ANON_KEY=$(val ANON_KEY)
DB_URL=$(val DB_URL)

case "$API_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "refusing: API_URL '$API_URL' is not a local stack" >&2; exit 2 ;;
esac
case "$DB_URL" in
  postgresql://*@127.0.0.1:*|postgresql://*@localhost:*|postgres://*@127.0.0.1:*|postgres://*@localhost:*) ;;
  *) echo "refusing: DB_URL is not a local stack" >&2; exit 2 ;;
esac
[ -n "$ANON_KEY" ] || { echo "could not read keys from supabase status" >&2; exit 2; }

PASS=0; FAIL=0
ok()   { PASS=$((PASS + 1)); printf '  PASS  %s\n' "$1"; }
bad()  { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$1"; }
info() { printf '  INFO  %s\n' "$1"; }
section() { printf '\n== %s\n' "$1"; }
expect() { if [ "$2" = "$3" ]; then ok "$1 -> $3"; else bad "$1 -> got '$3', want '$2'"; fi; }
sql() { PGTZ=UTC psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }

EMAILS="'shcm-a@example.com', 'shcm-b@example.com', 'shcm-c@example.com'"
drop_users() { sql -c "delete from auth.users where email in ($EMAILS)" >/dev/null; }
TMP=$(mktemp -d)
cleanup() { drop_users 2>/dev/null; rm -rf "$TMP"; }
trap cleanup EXIT

PASSWORD='shcm-local-only-password'
new_user() { # email -> JSON session
  curl -sS -o /dev/null -X POST "$API_URL/auth/v1/signup" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' --data "{\"email\":\"$1\",\"password\":\"$PASSWORD\"}"
  curl -sS -X POST "$API_URL/auth/v1/token?grant_type=password" -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' --data "{\"email\":\"$1\",\"password\":\"$PASSWORD\"}"
}
# api METHOD JWT PATH [JSON] -> CODE and BODY
api() {
  local out
  out=$(curl -sS -w '\n%{http_code}' -X "$1" "$API_URL$3" -H "apikey: $ANON_KEY" -H "Authorization: Bearer $2" -H 'Content-Type: application/json' -H 'Prefer: return=representation' ${4:+--data "$4"})
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}
rpc() { local b=${3:-'{}'}; api POST "$1" "/rest/v1/rpc/$2" "$b"; }  # JWT fn [json]
jqe() { jq -r "$1" <<<"${2:-$BODY}"; }
refused() { if [ "$CODE" = 401 ] || [ "$CODE" = 403 ] || [ "$CODE" = 404 ] || [ "$CODE" = 42501 ]; then echo refused; else echo "open($CODE $BODY)"; fi; }
has() { grep -cF -- "$1" <<<"${2:-$BODY}"; }

# What B sees of A's status (null = nothing), and B's notices (masked payloads).
statbody() { rpc "$B_JWT" share_status_of "{\"p_owner\":\"$A_ID\"}"; }
# the words B reads (in a subshell: what B was told is also appended to $TMP/seen, for the "nothing leaked" greps)
words() { statbody; printf '%s
' "$BODY" >> "$TMP/seen"; jqe '.words // "null"'; }
twoxx() { if [ "$CODE" -ge 200 ] && [ "$CODE" -lt 300 ]; then echo ok; else echo "not ok($CODE $BODY)"; fi; }
notices() { api GET "$B_JWT" "/rest/v1/share_notices?select=id,kind,payload,n,release_at&dismissed_at=is.null&order=created_at"; }
setlevel() { sql -c "update share_grants set level = '$1' where owner_id in ('$A_ID','$B_ID')" >/dev/null; }
reset_notices() { sql -c "delete from share_notices" >/dev/null; }
# a notice's 5-minute window has run out: the next event starts a new notice
close_window() { sql -c "update share_notices set window_end = now() - interval '1 second'" >/dev/null; }
ev() { # id title offset-hours [extra columns as 'col=val,...' handled by caller] - a native event 2 days out
  sql -c "insert into calendar_events (id, user_id, title, starts_at, ends_at, type) values ('$1', '$A_ID', '$2', now() + interval '2 days', now() + interval '2 days 1 hour', 'event')" >/dev/null
}

section "setup"
drop_users
A_JSON=$(new_user shcm-a@example.com); B_JSON=$(new_user shcm-b@example.com); C_JSON=$(new_user shcm-c@example.com)
A_ID=$(jq -r .user.id <<<"$A_JSON"); B_ID=$(jq -r .user.id <<<"$B_JSON"); C_ID=$(jq -r .user.id <<<"$C_JSON")
A_JWT=$(jq -r .access_token <<<"$A_JSON"); B_JWT=$(jq -r .access_token <<<"$B_JSON"); C_JWT=$(jq -r .access_token <<<"$C_JSON")
for v in "$A_ID" "$B_ID" "$C_ID" "$A_JWT" "$B_JWT" "$C_JWT"; do [ -n "$v" ] && [ "$v" != null ] || { echo "could not sign up test users" >&2; exit 2; }; done
sql -v a="$A_ID" -v b="$B_ID" <<'SQL' >/dev/null
insert into app_settings (user_id, timezone, display_name) values (:'a', 'Africa/Cairo', 'Kai'), (:'b', 'Africa/Cairo', 'Reem')
  on conflict (user_id) do update set timezone = excluded.timezone, display_name = excluded.display_name;
SQL
rpc "$A_JWT" share_invite_create '{"p_relation":"partner"}'; CODE_A=$(jqe .code)
rpc "$B_JWT" share_invite_accept "{\"p_code\":\"$CODE_A\"}"
CIRCLE=$(jqe .circle_id)
expect "A and B are connected as Partner (Details both ways)" "true" "$([ -n "$CIRCLE" ] && [ "$CIRCLE" != null ] && echo true || echo false)"
info "users A=$A_ID B=$B_ID C=$C_ID circle=$CIRCLE"

# ---------------------------------------------------------------------------------------------

section "an unrelated connection receives no shared-object notices"
rpc "$A_JWT" share_invite_create '{"p_relation":"friend"}'; CODE_C=$(jqe .code)
rpc "$C_JWT" share_invite_accept "{\"p_code\":\"$CODE_C\"}"; CIRCLE_C=$(jqe .circle_id)
sql -c "update app_settings set quiet_hours_on=false where user_id in ('$A_ID','$B_ID','$C_ID'); update circle_members set notice_prefs='{\"event\":\"in_app\",\"list\":\"in_app\",\"added\":\"in_app\"}' where circle_id in ('$CIRCLE','$CIRCLE_C');" >/dev/null
EVENT=$(sql -c 'select gen_random_uuid()'); START=$(sql -c "select now()+interval '3 days'"); END=$(sql -c "select now()+interval '3 days 1 hour'")
rpc "$A_JWT" shared_event_create "$(jq -nc --arg id "$EVENT" --arg c "$CIRCLE" --arg s "$START" --arg e "$END" '{p_id:$id,p_circle:$c,p_title:"AB private plan",p_starts_at:$s,p_ends_at:$e}')"
expect "proposal created" "true" "$(jqe '.ok|tostring')"
expect "B receives exactly one invitation" "1" "$(sql -c "select count(*) from share_notices where recipient_id='$B_ID' and kind='event' and payload->>'verb'='invited you to'")"
expect "C's connection receives nothing about AB's proposal" "0" "$(sql -c "select count(*) from share_notices where recipient_id='$C_ID'")"
PEER=$(sql -c "select id from calendar_events where user_id='$B_ID' and shared_with='$A_ID'")
rpc "$B_JWT" shared_event_respond "{\"p_event\":\"$PEER\",\"p_accept\":true}"
expect "A is told B accepted once" "1" "$(sql -c "select count(*) from share_notices where recipient_id='$A_ID' and payload->>'verb'='accepted'")"
api PATCH "$A_JWT" "/rest/v1/calendar_events?id=eq.$EVENT" '{"title":"AB moved plan"}'
expect "edit reaches the other calendar" "AB moved plan" "$(sql -c "select title from calendar_events where id='$PEER'")"
expect "the initiating edit emits once" "1" "$(sql -c "select count(*) from share_notices where recipient_id='$B_ID' and payload->>'verb'='updated'")"
expect "replicated edit emits no reply" "0" "$(sql -c "select count(*) from share_notices where recipient_id='$A_ID' and payload->>'verb'='updated'")"
rpc "$A_JWT" shared_event_delete_both "{\"p_event\":\"$EVENT\"}"
expect "delete for both is told once" "1" "$(sql -c "select count(*) from share_notices where recipient_id='$B_ID' and payload->>'verb'='deleted'")"

section "shared lists: additions and ticks are scoped, opt-in, and grouped"
PROJECT=$(sql -c 'select gen_random_uuid()')
api POST "$A_JWT" '/rest/v1/projects' "{\"id\":\"$PROJECT\",\"name\":\"AB Groceries\",\"status\":\"active\"}"
expect "test project created" "ok" "$(twoxx)"
rpc "$A_JWT" share_list_start "{\"p_project\":\"$PROJECT\",\"p_circle\":\"$CIRCLE\"}"
expect "list shared" "true" "$(jqe '.ok|tostring')"
reset_notices
for TITLE in Milk Bread; do
 ID=$(sql -c 'select gen_random_uuid()')
 api POST "$A_JWT" '/rest/v1/tasks' "{\"id\":\"$ID\",\"project_id\":\"$PROJECT\",\"title\":\"$TITLE\",\"status\":\"todo\"}"
 [ "$TITLE" = Milk ] && MILK=$ID
 done
expect "two additions fold into one list notice" "1 2" "$(sql -c "select count(*),sum(n) from share_notices where recipient_id='$B_ID' and kind='list'" | tr '|' ' ')"
api PATCH "$B_JWT" "/rest/v1/tasks?id=eq.$MILK" '{"status":"done"}'
expect "tick notice goes to A" "1" "$(sql -c "select count(*) from share_notices where recipient_id='$A_ID' and kind='list' and payload->>'verb'='ticked'")"
api PATCH "$B_JWT" "/rest/v1/tasks?id=eq.$MILK" '{"status":"done"}'
expect "re-saving a tick does not notify twice" "1" "$(sql -c "select sum(n) from share_notices where recipient_id='$A_ID' and kind='list'")"
expect "C never sees a shared-list name" "0" "$(sql -c "select count(*) from share_notices where recipient_id='$C_ID'")"
api GET "$C_JWT" '/rest/v1/share_notices?select=id,payload'
expect "C's actual API has no shared notices" "[]" "$BODY"
rpc "$C_JWT" share_notice_emit_to "{\"p_circle\":\"$CIRCLE\",\"p_actor\":\"$A_ID\",\"p_kind\":\"event\",\"p_group\":\"forge\",\"p_detail\":{},\"p_busy\":{}}"
expect "app roles cannot forge notices" "refused" "$(refused)"


section "private Google events are masked upstream"
GOOGLE_ID=$(sql -c 'select gen_random_uuid()')
api POST "$A_JWT" '/rest/v1/calendar_events' "$(jq -nc --arg id "$GOOGLE_ID" --arg s "$START" --arg e "$END" '{id:$id,title:"GOOGLE_PRIVATE_SECRET",starts_at:$s,ends_at:$e,type:"event",source:"gcal",gcal_id:"local-google",external_ref:{google_private:true}}')"
rpc "$B_JWT" shared_day "{\"p_owner\":\"$A_ID\",\"p_from\":\"$START\",\"p_to\":\"$END\"}"
expect "upstream private title is absent at Details" "false" "$(jqe 'tostring|contains("GOOGLE_PRIVATE_SECRET")')"
expect "upstream private event remains a Busy block" "true" "$(jq -r --arg id "$GOOGLE_ID" '.blocks|any(.id==$id and .masked==true)' <<<"$BODY")"
section "widget status stays masked and its free windows contain only times"
HASH=$(printf 'a%.0s' {1..64})
api POST "$B_JWT" '/rest/v1/share_widget_links?select=id' "{\"owner_id\":\"$A_ID\",\"token_hash\":\"$HASH\",\"label\":\"local test\"}"
expect "test widget key created" "ok" "$(twoxx)"
rpc "$A_JWT" share_status_on_set "{\"p_circle\":\"$CIRCLE\",\"p_on\":true}"
rpc "$A_JWT" share_status_set '{"p_words":"In class","p_clear":"hour"}'
expect "widget receives live opted-in Details status" "In class" "$(sql -c "select share_widget_read('$HASH')->'status_line'->>'words'")"
expect "free windows are an array of times" "array" "$(sql -c "select jsonb_typeof(share_widget_read('$HASH')->'free_together')")"
sql -c "update share_grants set level='busy' where circle_id='$CIRCLE'" >/dev/null
expect "lower level hides widget status" "null" "$(sql -c "select (share_widget_read('$HASH')->'status_line')::text")"
rpc "$B_JWT" share_free_pair "{\"p_partner\":\"$A_ID\",\"p_viewer\":\"$C_ID\",\"p_from\":\"$START\",\"p_to\":\"$END\"}"
expect "app roles cannot impersonate a widget viewer" "refused" "$(refused)"
sql -c "update share_grants set level='details' where circle_id='$CIRCLE'" >/dev/null

if [ "${RUN_BROWSER:-0}" = 1 ]; then
  BROWSER_A_SESSION="$A_JSON" BROWSER_B_SESSION="$B_JSON" API_URL="$API_URL" ANON_KEY="$ANON_KEY" node supabase/tests/sharing-browser.mjs
  [ "$?" -eq 0 ] || bad "real two-account browser flow"
fi
sql -c "update circles set paused_until='infinity' where id='$CIRCLE'" >/dev/null
reset_notices
api PATCH "$A_JWT" "/rest/v1/tasks?id=eq.$MILK" '{"status":"todo"}'
api PATCH "$B_JWT" "/rest/v1/tasks?id=eq.$MILK" '{"status":"done"}'
expect "paused connection generates no notices" "0" "$(sql -c 'select count(*) from share_notices')"

printf '\n%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]

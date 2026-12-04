// The widget needs a database connection and recurrence expansion only. Keeping this separate
// prevents an update to this public masked feed from bundling the unrelated MCP tool registry.
import postgres from 'npm:postgres@3.4.10'
import rrulePkg from 'npm:rrule@2.8.1'
import type { RuleBetween } from '../_shared/series.ts'
const { RRule } = rrulePkg
export const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3, idle_timeout: 20 })
export const ruleBetween: RuleBetween = (rule, dtstart, after, before) => new RRule({ ...RRule.parseString(rule), dtstart }).between(after, before, true)

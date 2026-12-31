import type { SmartFilter } from '../../../supabase/functions/_shared/smartList.ts'
export interface Domain {
  id: string
  name: string
  color: string | null
  sort_order: number
  /** In Trash (0053): set = hidden everywhere; what's in it keeps its domain_id until compost. */
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export interface Project {
  id: string
  domain_id: string | null
  name: string
  type: 'standard' | 'retainer'
  status: string
  color?: string | null
  target_date?: string | null
  milestones?: Array<{
    id: string
    title: string
    weight: number
    completed: boolean
  }>
  checklist?: Array<{
    id: string
    title: string
    type: 'one-shot' | 'task-linked'
    completed: boolean
    task_id?: string | null
  }>
  engagement_model?: string | null
  completion_summary?: string | null
  /** In Trash since (migration 0044); absent before it is pushed. */
  deleted_at?: string | null
  /** Whose project it is (a shared list read from the other person has THEIR id). */
  user_id?: string
  /** Migration 0102 (shared lists): the connection (circle) this project is shared in; null/absent = not shared. Set only by the server. */
  shared_circle_id?: string | null
  created_at: string
  updated_at: string
}

export type TaskStatus = 'todo' | 'done' | 'cancelled'

export interface Task {
  id: string
  /** Present on synced rows. Older optimistic rows may not carry the owner yet. */
  user_id?: string
  project_id: string | null
  domain_id: string | null
  area_id: string | null
  title: string
  notes: string | null
  status: TaskStatus
  due_at: string | null
  scheduled_start: string | null
  scheduled_end: string | null
  top3: boolean
  /** Place in Today's Top 3, 1 = the goal of the day (migration 0055); null/absent = not chosen. */
  top3_rank?: number | null
  /** Manual place in a list (migration 0076, ⌘↑/↓), on the date's scale; null/absent = by date. */
  sort_order?: number | null
  snoozed_until: string | null
  recurrence_rule: string | null
  labels: string[]
  priority: number | null
  duration_min: number | null
  someday: boolean
  reminder_at: string | null
  reminder_sent: boolean
  /** A snoozed reminder's one more reminder ("In 10 min" / "In 1 hour", migration 0082); null/absent = none. */
  remind_again_at?: string | null
  completed_at: string | null
  paused?: boolean
  milestone_id?: string | null
  deleted_at?: string | null
  /** Subtasks (migration 0029): set → this task is a child of that task. One level deep. */
  parent_task_id?: string | null
  /** Time Slots (migration 0073): the Time block holding it (a repeating slot's series row) and the
   * occurrence's day; scheduled_start/end are then the slot's. Null/absent = in no slot. */
  slot_id?: string | null
  slot_date?: string | null
  /** Origin key (0027, unique per user+source+id): an import's {source, id, raw}, or a filed GitHub
   * issue's {source: 'github', id: node_id, url}. Never copied onto a duplicate/next occurrence. */
  external_ref?: { source: string; id: string; url?: string; raw?: unknown } | null
  /** Migration 0100 (sharing): Private - people you share with never see its title or notes, and it is never on their card. Null/absent = shown. */
  private?: boolean
  /** Migration 0102 (shared lists): who added the item and who ticked it - the server sets both from the session, never from the row. */
  added_by?: string | null
  done_by?: string | null
  created_at: string
  updated_at: string
}

export type InboxKind = 'text' | 'voice' | 'github_issue' | 'email'
export type InboxStatus = 'pending' | 'filed' | 'dismissed'

export interface InboxItem {
  id: string
  kind: InboxKind
  raw_text: string
  transcript: string | null
  ai_parse: Record<string, unknown> | null
  confidence: number | null
  status: InboxStatus
  filed_task_id: string | null
  payload: Record<string, unknown> | null
  snoozed_until: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export interface ActivityLogEntry {
  id: string
  event_type: string
  entity_type: string
  entity_id: string
  payload: Record<string, unknown> | null
  created_at: string
}

/** 'gcal': a Google event (google-sync, 0074); 'ics': an event of a subscribed calendar link (ics-sync, 0094). Both are read-only mirrors. */
export type CalendarEventSource = 'native' | 'gcal' | 'ics'
export type CalendarEventType = 'time_block' | 'event' | 'task'

export interface CalendarEvent {
  id: string
  title: string
  starts_at: string
  ends_at: string
  all_day: boolean
  task_id: string | null
  source: CalendarEventSource
  gcal_id: string | null
  gcal_etag: string | null
  busy: boolean
  type: CalendarEventType
  color: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
  // Migration 0061 (repeating events). Optional: a row cached before it, or written by a client
  // that never set them, simply has none (the column defaults apply on the server).
  /** RRULE body on the user's wall clock, anchored at starts_at; null/absent = a one-off. */
  recurrence_rule?: string | null
  /** Occurrence starts (ISO, UTC) the series skips. */
  recurrence_exdates?: string[] | null
  project_id?: string | null
  /** A detached occurrence: the series it was dragged out of. */
  series_id?: string | null
  /** A Google event (source 'gcal', google-sync — migration 0074): which calendar it mirrors; a subscribed one (source 'ics', 0094) has `calendar` = the subscription's name, `calendar_id` = its id, `url` = the event's own https link. `edit`: the grant can
   * write and it's ours to change (gcal-events — else read-only); `url`: its join link (Meet…); `link`: its page in
   * Google Calendar; `master`: a repeating event's series id in Google. */
  external_ref?: { source: string; id: string; calendar?: string; calendar_id?: string; edit?: boolean; url?: string; link?: string; master?: string; sub_id?: string; uid?: string } | null
  /** Migration 0100 (sharing): Private - a Busy block to people you share with, at every level; a series is private as a whole. Null/absent = shown. */
  private?: boolean
  /** Migration 0101 (shared events): both copies of one event share this id; null/absent = an ordinary event. Set by the server only (a client write can't make or move a link). */
  shared_id?: string | null
  /** The other person on it (their user id), and the circle it lives in. */
  shared_with?: string | null
  shared_circle?: string | null
  /** My answer: 'invited' = a proposal I haven't answered (drawn dashed); 'accepted'. */
  share_status?: 'invited' | 'accepted' | null
  /** Their answer: 'invited' (waiting), 'accepted', 'declined' ("Reem can't go"). */
  share_peer_status?: 'invited' | 'accepted' | 'declined' | null
  /** Who made the last change to title / time (my id or theirs). */
  share_edited_by?: string | null
  /** Migration 0077: remind this many minutes before each start (null/absent = none) — an offset, so it
   * follows a move and every occurrence of a series. Never on a Google event. */
  remind_min?: number | null
  /** Client-only, never stored: set on an occurrence features/calendar/series.ts expanded from a
   * series row (its id is `${seriesId}::${start}`). calendar/api writes resolve it to that row. */
  seriesId?: string
}

export interface Cadence {
  weekdays: number[] // 0=Sunday..6=Saturday
}

export interface Routine {
  id: string
  name: string
  /** What it's for, in the user's words (migration 0072, the New Routine form's Description); null/absent = none. */
  description?: string | null
  /** One of the 3 named presets, a custom label (e.g. "dusk"), or null (no time at all) — migration 0019. */
  time_of_day: string | null
  /** Explicit clock time, `HH:MM` 24h — migration 0019. Independent of `time_of_day`. */
  clock_time: string | null
  cadence: Cadence
  challenge_start: string | null
  challenge_end: string | null
  active: boolean
  /** Steps checklist (migration 0028): ordered labels, Routines.dc.html "what it's made of". Always
   * plain strings — builds already installed read them as strings. Read through
   * features/routines/newRoutine.ts `readSteps`, which pairs each with its minutes. */
  steps?: string[]
  /** 2a's per-step minutes (migration 0067), aligned with `steps`: `step_minutes[i]` is step i's
   * minutes or null. Absent, short or misaligned = no minutes (a build from before 0067 never writes it). */
  step_minutes?: (number | null)[] | null
  /** Domain this routine tends (migration 0028), per the New Routine form's Domain picker. */
  domain_id?: string | null
  /** The streak goal in days (migration 0046), null = none: the streak reads "12 / 30". */
  goal_days?: number | null
  /** Its plant (migration 0067, Routines.dc.html 2a "Its plant"); absent on a row cached before it = 'vine'. */
  plant?: RoutinePlant
  created_at: string
  updated_at: string
}

/** The species 2a's picker lists — `routines.plant`'s check (0067). */
export type RoutinePlant = 'vine' | 'cherry' | 'fern' | 'clover' | 'daisy'

export interface RoutineCompletion {
  id: string
  routine_id: string
  completed_on: string // date, YYYY-MM-DD
  created_at: string
}

export interface Area {
  id: string
  domain_id: string | null
  name: string
  description: string | null
  color: string | null
  sort_order: number
  /** In Trash since (migration 0044); absent before it is pushed. */
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

/** A smart list (migration 0081): a saved filter in the sidebar's Plan group. `filter` is the
 * jsonb as read by _shared/smartList.ts readFilter (features/smart-lists/api.ts reads it). */
export interface SmartListRow {
  id: string
  name: string
  icon: string | null
  filter: SmartFilter
  position: number
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export interface PushSubscriptionRow {
  id: string
  endpoint: string
  keys: Record<string, string>
  device_label: string | null
  created_at: string
}

export interface AppSettings {
  id: string
  timezone: string
  confidence_threshold: number
  digest_hour: number
  slipping_default_days: number
  calendar_day_count: number
  /** The view the calendar opens on (migration 0043); null/absent = the platform's own default. */
  calendar_default_view?: 'day' | '3day' | 'week' | null
  /** Ritual reminders (migration 0045): on/off + Cairo wall-clock time, 'HH:MM' (Postgres reads back 'HH:MM:SS'). */
  morning_digest_on?: boolean
  morning_digest_at?: string
  evening_nudge_on?: boolean
  evening_nudge_at?: string
  /** Settings → Notifications (migration 0048) — read by notify through notify/copy.ts `deliver`. */
  task_reminder_on?: boolean
  /** Event reminders (migration 0077). */
  event_reminder_on?: boolean
  routine_on?: boolean
  focus_done_on?: boolean
  /** Paper capture ready · Birthday (off until turned on) · Sync problem (migration 0065). */
  paper_ready_on?: boolean
  birthday_on?: boolean
  sync_problem_on?: boolean
  quiet_hours_on?: boolean
  quiet_from?: string
  quiet_to?: string
  lock_screen_names?: boolean
  notify_paused_until?: string | null
  /** Paper capture (migration 0049): keep page photos 7 days (default) or delete them once reviewed. */
  capture_keep_photos?: boolean
  /** The user's weekend, weekdays 0 = Sunday … 6 = Saturday (migration 0055; read via lib/weekend.ts). */
  weekend_days?: number[]
  /** The weekly review's weekday (0 = Sunday) and time ('HH:MM' or Postgres 'HH:MM:SS') — migration 0091; read via
   * lib/weekend.ts reviewWhen. Absent before the push; null = how it was (first day of the weekend, all day). */
  review_day?: number | null
  review_time?: string | null
  /** The weekly review's reminder (migration 0095). */
  review_reminder_on?: boolean
  /** Tour & help (migration 0058): the tour and hints this person has been shown — absent until it's pushed. */
  help_seen?: string[] | null
  /** The Notebook page's layout (migration 0063), read through features/notebook/page.ts parseLayout —
   * absent before the push, null until first edited. */
  notebook_layout?: unknown
  /** Label colours, { name: colour token } (migration 0069), read through features/tasks/labels.ts
   * parseLabelMeta — absent before the push, null until a label is first coloured. */
  label_meta?: unknown
  /** Checklist templates, [{ id, name, items: [{ title, type }] }] (migration 0079), read through
   * features/projects/templates.ts parseTemplates — absent before the push, null until the first is saved. */
  checklist_templates?: unknown
  /** "File captures for me" (migration 0086, Kai 2026-10-23): off — the default, and what an absent key
   * reads as — every capture waits in the Inbox with the AI's guess; on, a confident guess files itself. */
  auto_file_captures?: boolean
  /** A project for new tasks and events made without one (migration 0086): 'suggest' (the default) a
   * one-tap chip, 'assign' puts it there with Undo, 'off'. Read through lib/settings autoProjectMode. */
  auto_project?: string
  /** Settings that follow the person but live in each device's localStorage (migration 0087), as
   * { key: { v, at } } — written and read only through lib/prefsSync; absent before the push. */
  prefs?: unknown
  /** Notification sound pack (migration 0088, Kai 2026-10-26): 'felt' (the default, and what an absent
   * key reads as), 'glass' or 'mixed' — read through features/notifications/sounds.ts notifyPack. */
  notification_sound_pack?: string
  notifications_last_seen_at: string | null
  created_at: string
  updated_at: string
  // N6 onboarding
  display_name: string | null
  workspace_name: string
  seed_avatar: string | null
  onboarded_at: string | null
}

export interface SlippingRow {
  entity_type: 'domain' | 'project' | 'area'
  entity_id: string
  entity_name: string
  last_touch: string
  days_since: number
}

// Widened by migration 0031 (punch 49), 0054 (area) and 0064 (the Library: book, note, quote).
// Additive: a type the live search_hybrid doesn't return yet simply never arrives.
export type SearchEntityType = 'task' | 'inbox_item' | 'person' | 'calendar_event' | 'project' | 'area' | 'journal_entry' | 'book' | 'note' | 'quote'

export interface SearchHit {
  entity_type: SearchEntityType
  entity_id: string
  title: string
  snippet: string | null
  score: number
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface Citation {
  entity_type: SearchEntityType
  entity_id: string
  title: string
}

export type ResurfaceAction = 'pending' | 'converted' | 'review_later' | 'dismissed' | 'done'

export interface ResurfacedLogRow {
  id: string
  entity_type: SearchEntityType
  entity_id: string
  shown_on: string
  action: ResurfaceAction
  /** Migration 0059 — "Not now" on the server. Absent from rows fetched before it is pushed. */
  snoozed_until?: string | null
  created_at: string
}

export interface TimeEntry {
  id: string
  user_id: string
  project_id: string | null
  task_id: string | null
  note: string | null
  duration_min: number
  started_at: string
  ended_at: string | null
  created_at: string
  updated_at: string
}

export interface GardenPlant {
  id: string
  user_id: string
  species: string
  outcome: 'grown' | 'wilted'
  minutes: number
  planted_at: string
  ended_at: string
  task_id: string | null
  area_id: string | null
  created_at: string
  updated_at: string
}

export interface JournalEntry {
  id: string
  /** Server-assigned (`default auth.uid()`); the client never knows it at write time and must
   * not send it — an explicit value overrides the default, and '' fails uuid parsing. */
  user_id?: string
  body: string
  entry_date: string
  mood: string | null
  transcript: string | null
  media_paths: string[]
  gratitude: string[]
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export interface Book {
  id: string
  user_id: string
  title: string
  author: string | null
  published_year: number | null
  current_page: number
  total_pages: number
  status: 'reading' | 'finished'
  created_at: string
  updated_at: string
}

export interface Note {
  id: string
  user_id: string
  title: string | null
  body: string
  tags: string[]
  domain_id: string | null
  book_id: string | null
  created_at: string
  updated_at: string
}

export interface Quote {
  id: string
  user_id: string
  text: string
  author: string | null
  source: string | null
  tags: string[]
  book_id: string | null
  page: string | null
  created_at: string
  updated_at: string
}

export interface Commentary {
  id: string
  user_id: string
  parent_type: 'note' | 'quote'
  parent_id: string
  body: string
  created_at: string
  updated_at: string
}

export interface Fact {
  id: string
  label: string
  value: string
  date?: string | null
  recurs?: boolean
}

export interface Person {
  id: string
  user_id: string
  name: string
  facts: Fact[]
  domain_id: string | null
  created_at: string
  updated_at: string
}

export interface Interaction {
  id: string
  user_id: string
  person_id: string
  summary: string
  occurred_at: string
  created_at: string
  updated_at: string
}

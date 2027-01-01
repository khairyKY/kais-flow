import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { queryClient } from './queryClient'
import { useAuth } from '../features/auth/AuthProvider'
import { useAppSettings } from './settings'
import type { Project } from './types'

const SYNCED_TABLES = [
  'domains',
  'projects',
  'areas',
  'tasks',
  'inbox_items',
  'calendar_events',
  'journal_entries',
  'routines',
  'routine_completions',
  'resurfaced_log',
  'time_entries',
  'garden_plants',
  'smart_lists',
  // Sharing (migration 0100): ONE row per user, a timestamp - "something you can see changed". It never carries a task, an event or a
  // title; the screens re-ask the masked `shared_day`. A write by someone you share with, a level, a pause or a leave bumps it.
  'share_pings',
] as const

// Tables carrying `deleted_at` that the Trash page (features/trash/api.ts) unions over —
// any change to them can move rows in/out of the trash list.
const TRASHED_TABLES = new Set(['tasks', 'inbox_items', 'calendar_events', 'journal_entries', 'projects', 'areas', 'domains'])

/** A burst of changes is ONE refetch (gcal-events). google-sync lands a hundred rows at a time (a first sync, a calendar
 * ticked on), Realtime sends a message per row, and each used to cancel the refetch before it and start another — a hundred
 * reads of every row, the screen redrawn on the last. Now a table's invalidation waits for a quiet moment (DEBOUNCE_MS),
 * and for no longer than MAX_WAIT_MS however steady the stream: the screen stays within a second or two of the data. */
export const DEBOUNCE_MS = 300
export const MAX_WAIT_MS = 2000
const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; since: number }>()

export function invalidateSoon(table: string): void {
  const now = Date.now()
  const w = waiting.get(table)
  if (w) clearTimeout(w.timer)
  const since = w?.since ?? now
  const timer = setTimeout(() => {
    waiting.delete(table)
    void queryClient.invalidateQueries({ queryKey: [table] })
    if (TRASHED_TABLES.has(table)) void queryClient.invalidateQueries({ queryKey: ['deleted_items'] })
    // Someone you share with changed something: their day (masked) and the connections are asked again.
    if (table === 'share_pings') {
      void queryClient.invalidateQueries({ queryKey: ['shared_day'] })
      void queryClient.invalidateQueries({ queryKey: ['share_connections'] })
      // P2 (0103): her status and the notices waiting for me are asked again too.
      void queryClient.invalidateQueries({ queryKey: ['shared_status'] })
      void queryClient.invalidateQueries({ queryKey: ['partner_notices'] })
    }
  }, Math.max(0, Math.min(DEBOUNCE_MS, since + MAX_WAIT_MS - now)))
  waiting.set(table, { timer, since })
}

/** Everything the realtime channel would have told us: every synced table goes stale and its open screens refetch
 * (one debounced refetch per table). Realtime never replays what it missed — a window hidden in the tray, a machine
 * asleep, a dropped socket — so whenever the channel may have been down (the window shown or focused again, the network
 * back, the channel rejoined) the data is read again. Without it a block the MCP wrote meanwhile stayed missing until a
 * full quit and reopen. */
export function resyncAll(tables: readonly string[] = SYNCED_TABLES): void {
  for (const t of tables) invalidateSoon(t)
}

/** SUBSCRIBED only means the socket joined. Database changes start at this later message, and one made in between is never
 * sent (a partner's addition stayed off the owner's screen), so the tables are read again once it comes. */
export function onChangesLive(channel: ReturnType<typeof supabase.channel>, live: () => void): void {
  channel.on('system', {}, (m) => { if (m.extension === 'postgres_changes' && m.status === 'ok') live() })
}

/** Subscribes to realtime changes on every synced table and invalidates the matching query cache.
 * Scale (free tier: 200 concurrent connections, 2M messages/month): only this user's rows
 * (`filter`, so Realtime doesn't RLS-check every user's change against every subscriber), and no
 * connection while the tab is hidden — returning refetches on focus anyway (TanStack default). */
export function useRealtimeSync() {
  const uid = useAuth().session?.user.id
  // app_settings too once migration 0087 has put it in the publication (its row then carries `prefs`): a
  // setting changed on one device shows on the others while they're open. Not before — a table outside
  // the publication could fail the whole channel.
  const settingsLive = useAppSettings().data?.prefs !== undefined
  useEffect(() => {
    if (!uid) return
    let channel: ReturnType<typeof supabase.channel> | null = null
    const open = () => {
      if (channel) return
      channel = supabase.channel('kf-realtime')
      for (const table of settingsLive ? [...SYNCED_TABLES, 'app_settings'] : SYNCED_TABLES) {
        channel.on(
          'postgres_changes' as never,
          { event: '*', schema: 'public', table, filter: `user_id=eq.${uid}` },
          () => invalidateSoon(table),
        )
      }
      onChangesLive(channel, () => resyncAll())
      channel.subscribe((status) => {
        // The first join also closes the gap between the persisted snapshot and this socket.
        // Reloading just after a partner's edit can otherwise restore a fresh-looking older list.
        if (status === 'SUBSCRIBED') resyncAll()
      })
    }
    const close = () => {
      if (channel) void supabase.removeChannel(channel)
      channel = null
    }
    const onVisibility = () => {
      if (document.hidden) return close()
      open()
      resyncAll()
    }
    // A tray window that is hidden and shown again may never flip document.hidden (the shells hide the OS window, not
    // the page), so focus and the network coming back resync too. A burst is cheap: invalidateSoon debounces.
    const onWake = () => !document.hidden && resyncAll()
    if (!document.hidden) open()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onWake)
    window.addEventListener('online', onWake)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onWake)
      window.removeEventListener('online', onWake)
      close()
    }
  }, [uid, settingsLive])
}

/** Shared lists (migration 0102): the other person's items and the list itself arrive on their own channel, because the main one
 * filters on `user_id = me`. Only the projects shared WITH me (theirs, shared in a connection) are asked for; Realtime checks each
 * row against the same membership policy the API does, so nothing outside those lists can ever arrive. Mine need no channel: their
 * rows are mine (a tick by the other person is written under my user_id). */
export function useSharedListsRealtime() {
  const uid = useAuth().session?.user.id
  // The ids come from the projects cache (read here, not through a hook: this file stays free of the features' imports).
  const [ids, setIds] = useState('')
  useEffect(() => {
    const read = () => {
      const rows = queryClient.getQueryData<Project[]>(['projects']) ?? []
      setIds(rows.filter((p) => p.shared_circle_id && p.user_id && p.user_id !== uid).map((p) => p.id).sort().slice(0, 100).join(','))
    }
    read()
    // Only when the data changes ('updated'): observers are added during a render (SmartListNav's useProjects), and a
    // setState here then would update AppLayout mid-render (React's "Cannot update a component while rendering").
    return queryClient.getQueryCache().subscribe((e) => { if (e.type === 'updated' && e.query.queryKey[0] === 'projects') read() })
  }, [uid])
  useEffect(() => {
    if (!uid || !ids) return
    let channel: ReturnType<typeof supabase.channel> | null = null
    const open = () => {
      if (channel) return
      channel = supabase.channel('kf-realtime-lists')
      channel.on('postgres_changes' as never, { event: '*', schema: 'public', table: 'tasks', filter: `project_id=in.(${ids})` }, () => invalidateSoon('tasks'))
      channel.on('postgres_changes' as never, { event: '*', schema: 'public', table: 'projects', filter: `id=in.(${ids})` }, () => invalidateSoon('projects'))
      onChangesLive(channel, () => resyncAll(['tasks', 'projects']))
      channel.subscribe()
    }
    const close = () => {
      if (channel) void supabase.removeChannel(channel)
      channel = null
    }
    const onVisibility = () => (document.hidden ? close() : open())
    if (!document.hidden) open()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      close()
    }
  }, [uid, ids])
}

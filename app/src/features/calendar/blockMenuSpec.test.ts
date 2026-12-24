import { beforeEach, describe, expect, it, beforeAll } from 'vitest'
import { setHour24 } from '../../lib/clock'
import { setAppZone } from '../../lib/appZone'
import type { CalendarEvent } from '../../lib/types'
import { aiPrompts, besideBlock, blockMenuSpec, crossesDays, isSynced, isUntitled, remindLabel, repeatCheckName, repeatLabel } from './blockMenuSpec'

// These read times on the 24-hour clock (lib/clock, Kai 2026-10-22); the 12-hour one is lib/clock.test's.
beforeAll(() => setHour24(true))

const block = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'b1', title: 'Deep work — Forecasting', starts_at: '2026-07-29T06:00:00.000Z', ends_at: '2026-07-29T08:00:00.000Z', all_day: false,
  task_id: null, source: 'native', gcal_id: null, gcal_etag: null, busy: true, type: 'time_block', color: null,
  created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', ...over,
})
const keys = (e: CalendarEvent, ctx?: Parameters<typeof blockMenuSpec>[1]) => blockMenuSpec(e, ctx).map((r) => r.key)
const NOW = new Date('2026-07-29T05:00:00.000Z')

describe('blockMenuSpec — Calendar.dc.html §5, a menu not a form', () => {
  beforeEach(() => setAppZone('Africa/Cairo'))

  it('5a a task block: when · project, the task as a quiet group, Unschedule ⌫, Delete last — no Repeat', () => {
    const spec = blockMenuSpec(block({ task_id: 't1', type: 'task' }), { task: { title: 'Host all the AI in one place', status: 'todo' }, projectName: 'Forecasting', now: NOW })
    expect(spec.map((r) => r.key)).toEqual(['date', 'time', 'project', 'private', 'complete', 'open', 'unschedule', 'delete'])
    expect(spec[0]).toMatchObject({ label: 'Wed, Jul 29', sub: true })
    expect(spec[1]).toMatchObject({ label: '09:00 – 11:00', hint: '2h', sub: true }) // Cairo, UTC+3
    expect(spec[2]).toMatchObject({ label: 'Forecasting', unset: false })
    expect(spec[3]).toMatchObject({ key: 'private', label: 'Private', on: false }) // sharing: the task's own flag
    expect(spec[4]).toMatchObject({ label: 'Complete', divider: true, caption: { label: 'From task', text: 'Host all the AI in one place' } })
    expect(spec[6]).toMatchObject({ label: 'Unschedule', hint: '⌫', divider: true })
    expect(spec.at(-1)).toMatchObject({ key: 'delete', label: 'Delete', destructive: true, sub: false })
    expect(spec.filter((r) => r.destructive)).toHaveLength(1)
  })

  it('a missed task block offers Replan…; a done one Reopen', () => {
    expect(keys(block({ task_id: 't1' }), { task: { title: 'x', status: 'todo' }, missed: true })).toContain('replan')
    expect(blockMenuSpec(block({ task_id: 't1' }), { task: { title: 'x', status: 'done' } }).find((r) => r.key === 'complete')?.label).toBe('Reopen')
  })

  it('5c a plain block: Repeat, Link a task…, More (kind + busy, the deviation), Delete', () => {
    const spec = blockMenuSpec(block(), { now: NOW })
    expect(spec.map((r) => r.key)).toEqual(['date', 'ends', 'time', 'allday', 'project', 'private', 'repeat', 'remind', 'link', 'more', 'delete'])
    expect(spec.find((r) => r.key === 'project')).toMatchObject({ label: 'No project', unset: true })
    expect(spec.find((r) => r.key === 'repeat')).toMatchObject({ label: 'Does not repeat', unset: true, sub: true })
    expect(spec.at(-1)).toMatchObject({ key: 'delete', hint: '⌫' }) // p7e A4: Backspace deletes it
  })

  it('Duplicate (Kai 2026-10-17, menu B): an event and a task block — never a Time block (a slot repeats) or a block whose task is not loaded; a Google event duplicates as an event of our own', () => {
    const menu = { mode: 'menu' as const, now: NOW }
    expect(keys(block({ type: 'event' }), menu)).toEqual(['details', 'duplicate', 'ai', 'copylink', 'delete'])
    expect(keys(block({ type: 'event', recurrence_rule: 'FREQ=WEEKLY' }), menu)).toContain('duplicate')
    expect(keys(block(), menu)).not.toContain('duplicate')
    expect(keys(block({ type: 'event', source: 'gcal' }), menu)).toContain('duplicate')
    expect(keys(block({ task_id: 't1', type: 'task' }), menu)).not.toContain('duplicate')
    expect(keys(block({ type: 'event' }), { now: NOW })).not.toContain('duplicate') // the details hold none of menu B's rows
  })

  it('cal-clicks: menu B (the right-click) holds what the details lack, plus the old quick menu’s rows', () => {
    const menu = { mode: 'menu' as const, now: NOW }
    // A Time block: Details (the old Edit), Work with AI ›, Copy link, Delete.
    expect(keys(block(), menu)).toEqual(['details', 'focus', 'ai', 'copylink', 'delete'])
    // A task block: Complete · Open task (the old Edit Task) · Replan… when missed · Duplicate · AI · link · Unschedule · Delete.
    expect(keys(block({ task_id: 't1', type: 'task' }), { ...menu, task: { title: 'x', status: 'todo' }, missed: true })).toEqual(['complete', 'open', 'replan', 'focus', 'duplicate', 'ai', 'copylink', 'unschedule', 'delete'])
    // A read-only Google event: its details, Google Calendar, a copy of our own, the chat and its link — nothing to change or delete.
    expect(keys(block({ source: 'gcal', type: 'event' }), menu)).toEqual(['details', 'gopen', 'duplicate', 'ai', 'copylink'])
    // A repeat's Delete is one row: the scope question asks This / Following / All.
    expect(blockMenuSpec(block({ type: 'event', recurrence_rule: 'FREQ=WEEKLY' }), menu).at(-1)).toMatchObject({ key: 'delete', sub: false })
    expect(blockMenuSpec(block({ type: 'event', recurrence_rule: 'FREQ=WEEKLY' }), menu).at(-1)?.hint).toBeUndefined()
    // The divider starts the AI group when nothing above it did.
    expect(blockMenuSpec(block(), menu).find((r) => r.key === 'ai')?.divider).toBe(true)
  })

  it('a repeating block: no Link a task, and Delete asks the scope (This / Following / All)', () => {
    const spec = blockMenuSpec(block({ recurrence_rule: 'FREQ=WEEKLY' }))
    expect(spec.map((r) => r.key)).toEqual(['date', 'ends', 'time', 'allday', 'project', 'private', 'repeat', 'remind', 'more', 'delete'])
    expect(spec.find((r) => r.key === 'repeat')?.label).toBe('Repeats weekly')
    expect(spec.at(-1)).toMatchObject({ key: 'delete', sub: false }) // cal-clicks: the scope question asks
    expect(spec.at(-1)?.hint).toBeUndefined() // ⌫ never deletes a series' occurrence unasked
    expect(blockMenuSpec(block({ id: 'b1::x', seriesId: 'b1', recurrence_rule: 'FREQ=DAILY' })).at(-1)?.hint).toBeUndefined()
  })

  it('puts Change length second, right after Complete or Details in the phone grid menu', () => {
    const menu = { mode: 'menu' as const, phoneGrid: true }
    const taskBlock = block({ type: 'task', task_id: 't1', ends_at: '2026-07-29T06:45:00.000Z' })
    const task = { title: 'Test', status: 'todo' as const }
    const taskMenu = blockMenuSpec(taskBlock, { ...menu, task })
    expect(taskMenu.slice(1, 4)).toMatchObject([{ key: 'length', label: 'Change length', hint: '45m' }, { key: 'open' }, { key: 'focus' }])
    expect(keys(taskBlock, { ...menu, task, missed: true }).slice(1, 5)).toEqual(['length', 'open', 'replan', 'focus'])
    expect(keys(taskBlock, { ...menu, task: { ...task, status: 'done' } }).slice(1, 3)).toEqual(['length', 'open'])
    expect(keys(block({ type: 'event' }), menu).slice(0, 2)).toEqual(['details', 'length'])
    const google = block({ type: 'event', source: 'gcal', external_ref: { source: 'gcal', id: 'google-event', edit: true } })
    expect(keys(google, menu).slice(0, 2)).toEqual(['details', 'length'])
    const shared = block({ shared_id: 'shared', share_status: 'invited', type: 'event' })
    expect(keys(shared, menu).slice(0, 3)).toEqual(['details', 'length', 'accept'])
  })

  it('leaves Change length out of desktop, phone details and blocks that cannot be resized in the hours grid', () => {
    const menu = { mode: 'menu' as const, phoneGrid: true }
    expect(keys(block(), { mode: 'menu' })).not.toContain('length')
    expect(keys(block(), { phoneGrid: true })).not.toContain('length')
    expect(keys(block({ all_day: true }), menu)).not.toContain('length')
    expect(keys(block({ ends_at: '2026-07-29T22:00:00.000Z' }), menu)).not.toContain('length')
    expect(keys(block({ ends_at: '2026-07-30T08:00:00.000Z' }), menu)).not.toContain('length')
    expect(keys(block({ source: 'gcal' }), menu)).not.toContain('length')
    expect(keys(block({ source: 'ics' }), menu)).not.toContain('length')
  })

  it('an all-day block reads "All day" with no length picker, its date in no zone', () => {
    const spec = blockMenuSpec(block({ all_day: true, starts_at: '2026-07-29T00:00:00.000Z', ends_at: '2026-07-30T00:00:00.000Z' }))
    expect(spec[0].label).toBe('Wed, Jul 29')
    expect(spec[1]).toMatchObject({ key: 'ends', label: 'Wed, Jul 29' }) // F7: one day — it ends the day it starts
    expect(spec.find((r) => r.key === 'allday')).toMatchObject({ on: true })
    expect(spec.map((r) => r.key)).not.toContain('time')
    expect(spec.map((r) => r.key)).not.toContain('remind') // no start time to count back from
  })

  it('A12 Remind: quiet "No reminder" until set, then the offset in words', () => {
    expect(blockMenuSpec(block()).find((r) => r.key === 'remind')).toMatchObject({ label: 'No reminder', unset: true, sub: true })
    expect(blockMenuSpec(block({ remind_min: 15 })).find((r) => r.key === 'remind')).toMatchObject({ label: 'Remind 15 min before', unset: false })
    expect(remindLabel(0)).toBe('Remind at start')
    expect(remindLabel(60)).toBe('Remind 1 hr before')
    expect(remindLabel(45)).toBe('Remind 45 min before')
  })

  it('5c a block made a moment ago with no title: Discard instead of Delete', () => {
    const fresh = block({ title: 'New event', created_at: '2026-07-29T04:58:00.000Z' })
    expect(isUntitled(fresh, NOW)).toBe(true)
    expect(blockMenuSpec(fresh, { now: NOW }).at(-1)?.label).toBe('Discard')
    expect(isUntitled(block({ title: 'New event' }), NOW)).toBe(false) // named so long ago, it's a name
    expect(isUntitled(block({ created_at: '2026-07-29T04:58:00.000Z' }), NOW)).toBe(false)
  })

  it('the popover sits beside the block: right when it fits, else left, top-aligned (zoom-aware)', () => {
    expect(besideBlock({ left: 100, right: 300, top: 50 }, 1280)).toEqual({ x: 308, y: 50 })
    expect(besideBlock({ left: 1000, right: 1200, top: 50 }, 1280)).toEqual({ x: 1000 - 8 - 272, y: 50 })
    expect(besideBlock({ left: 1000, right: 1200, top: 50 }, 1280, 1.25)).toEqual({ x: 1000 - 10 - 340, y: 50 })
  })

  it('menu B: Work with AI › offers requests about this block (subtasks only for a task); repeat B names the box', () => {
    const ai = aiPrompts(block({ type: 'event', title: 'Lunch with Omar' }), false)
    expect(ai.map((p) => p.label)).toEqual(['Find a better time', 'Reschedule…', 'Summarise'])
    expect(ai[0].text).toBe('Find a better time for "Lunch with Omar" (Wed, Jul 29, 09:00–11:00) this week.')
    expect(aiPrompts(block({ task_id: 't1' }), true)[0]).toMatchObject({ label: 'Break into subtasks' })
    expect(repeatCheckName(false, 'FREQ=WEEKLY')).toBe('Complete this occurrence (repeats weekly)')
    expect(repeatCheckName(true, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Reopen this occurrence (repeats every weekday)')
  })

  it('repeat labels follow the task menu’s words', () => {
    expect(repeatLabel(null)).toBe('Does not repeat')
    expect(repeatLabel('FREQ=MONTHLY')).toBe('Repeats monthly')
    // a custom rule (the shared Repeat editor) reads in words
    expect(repeatLabel('FREQ=WEEKLY;BYDAY=MO,WE')).toBe('Every week on Monday, Wednesday')
    expect(repeatLabel('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Every weekday')
  })
})

describe('a Google event (B1): read-only', () => {
  beforeEach(() => setAppZone('Africa/Cairo'))

  it('says when and from which calendar, Open in Google Calendar, Duplicate as my event — nothing opens, nothing to delete', () => {
    const e = block({ source: 'gcal', type: 'event', title: 'Fajr', external_ref: { source: 'gcal', id: 'p/e1', calendar: 'Prayer times', calendar_id: 'p' } })
    const spec = blockMenuSpec(e, { now: NOW })
    expect(isSynced(e)).toBe(true)
    expect(spec.map((r) => r.key)).toEqual(['date', 'time', 'google', 'gopen', 'private', 'duplicate'])
    expect(spec.every((r) => !r.sub && !r.destructive)).toBe(true)
    expect(spec.at(-1)).toMatchObject({ label: 'Duplicate as my event' })
    expect(spec[1]).toMatchObject({ label: '09:00 – 11:00', hint: '2h' })
    expect(spec[2]).toMatchObject({ label: 'From Google · Prayer times', divider: true })
    expect(blockMenuSpec(block({ source: 'gcal', all_day: true }))[1]).toMatchObject({ label: 'All day' })
    expect(isSynced(block())).toBe(false)
  })

  it('gcal-events: Join when Google gave a link; one that is ours to change edits its date and time and deletes', () => {
    const ref = { source: 'gcal', id: 'p/e1', calendar: 'Kai', calendar_id: 'p' }
    const mine = block({ source: 'gcal', type: 'event', external_ref: { ...ref, edit: true, url: 'https://meet.google.com/abc-defg-hij' } })
    const spec = blockMenuSpec(mine, { now: NOW })
    expect(spec.map((r) => r.key)).toEqual(['date', 'ends', 'time', 'google', 'join', 'gopen', 'private', 'delete'])
    expect(spec[0]).toMatchObject({ sub: true })
    expect(spec[1]).toMatchObject({ key: 'ends', sub: true })
    expect(spec[2]).toMatchObject({ key: 'time', sub: true })
    expect(spec.at(-1)).toMatchObject({ key: 'delete', destructive: true })
    expect(keys(mine, { mode: 'menu', now: NOW })).toEqual(['details', 'join', 'gopen', 'duplicate', 'ai', 'copylink', 'delete'])
    // A repeating one's Delete is the scope question: no ⌫ hint.
    const weekly = block({ source: 'gcal', type: 'event', external_ref: { ...ref, edit: true, master: 'series' } })
    expect(blockMenuSpec(weekly, { now: NOW }).at(-1)?.hint).toBeUndefined()
    // Not ours: no Join without a link, no Delete, nothing that opens.
    const theirs = block({ source: 'gcal', type: 'event', external_ref: ref })
    expect(keys(theirs, { now: NOW })).not.toContain('join')
    expect(keys(theirs, { now: NOW })).not.toContain('delete')
  })
})

describe('a subscribed-calendar event (ics-subscribe): read-only, from a link', () => {
  beforeEach(() => setAppZone('Africa/Cairo'))

  it('says it comes from the subscription, offers no Google Calendar page, and duplicates as my event', () => {
    const e = block({ source: 'ics', type: 'event', title: 'الفجر', external_ref: { source: 'ics', id: 's/u/', calendar: 'مواقيت الصلاة', calendar_id: 's' } })
    const spec = blockMenuSpec(e, { now: NOW })
    expect(isSynced(e)).toBe(true)
    expect(spec.map((r) => r.key)).toEqual(['date', 'time', 'google', 'private', 'duplicate'])
    expect(spec[2]).toMatchObject({ label: 'From subscription · مواقيت الصلاة' })
    expect(spec.every((r) => !r.sub && !r.destructive)).toBe(true)
    expect(keys(e, { now: NOW, mode: 'menu' })).toEqual(['details', 'duplicate', 'ai', 'copylink'])
    expect(keys({ ...e, external_ref: { ...e.external_ref!, url: 'https://meet.example.test/x' } }, { now: NOW })).toContain('join')
  })
})

describe('F7 multi-day rows', () => {
  const trip = block({ all_day: true, starts_at: '2026-07-06T00:00:00.000Z', ends_at: '2026-07-10T00:00:00.000Z' }) // Mon 6 – Thu 9
  const night = block({ starts_at: '2026-07-06T19:00:00.000Z', ends_at: '2026-07-06T23:00:00.000Z' }) // Mon 22:00 – Tue 02:00 Cairo

  it('an all-day trip: Starts the first day, Ends the last day (inclusive), All day ticked', () => {
    const spec = blockMenuSpec(trip)
    expect(spec[0]).toMatchObject({ key: 'date', label: 'Mon, Jul 6', hint: 'Starts' })
    expect(spec[1]).toMatchObject({ key: 'ends', label: 'Thu, Jul 9', hint: 'Ends', sub: true })
  })

  it('a night event crossing midnight: Starts and Ends carry the times, the one-day Time row steps aside', () => {
    const spec = blockMenuSpec(night)
    expect(spec.map((r) => r.key).slice(0, 3)).toEqual(['date', 'ends', 'allday'])
    expect(spec[0].label).toMatch(/^Mon, Jul 6 · /)
    expect(spec[1].label).toMatch(/^Tue, Jul 7 · /)
    expect(crossesDays(night)).toBe(true)
  })

  it('a task block keeps its single Date row', () => {
    expect(blockMenuSpec(block({ task_id: 't1' }), { task: { title: 'x', status: 'todo' } }).map((r) => r.key)).toEqual(['date', 'time', 'project', 'private', 'complete', 'open', 'unschedule', 'delete'])
  })
})

describe('a shared event (partner sharing P2, 0101)', () => {
  beforeEach(() => setAppZone('Africa/Cairo'))
  const shared = (over: Partial<CalendarEvent> = {}) => block({ type: 'event', shared_id: 's1', shared_with: 'u2', share_status: 'accepted', share_peer_status: 'accepted', ...over })

  it('says where it stands; no Private, no Repeat; Remove from mine, then Delete for both last (the phone footer shows the last row)', () => {
    const spec = blockMenuSpec(shared(), { sharedName: 'Reem' })
    expect(spec[0]).toMatchObject({ key: 'shared', label: 'With Reem' })
    const k = spec.map((r) => r.key)
    expect(k).not.toContain('private')
    expect(k).not.toContain('repeat')
    expect(k.slice(-2)).toEqual(['removemine', 'deleteboth'])
    expect(spec.at(-1)).toMatchObject({ key: 'deleteboth', label: 'Delete for both', destructive: true })
    expect(k).not.toContain('delete')
  })
  it('a proposal I have not answered: Accept at the top, Decline last (no Delete for both yet)', () => {
    const spec = blockMenuSpec(shared({ share_status: 'invited' }), { sharedName: 'Reem' })
    expect(spec.slice(0, 2).map((r) => r.key)).toEqual(['shared', 'accept'])
    expect(spec[0].label).toBe('Reem invited you')
    expect(spec.at(-1)).toMatchObject({ key: 'decline', label: 'Decline', destructive: true })
    expect(spec.map((r) => r.key)).not.toContain('deleteboth')
  })
  it('waiting and declined read in her words', () => {
    expect(blockMenuSpec(shared({ share_peer_status: 'invited' }), { sharedName: 'Reem' })[0].label).toBe('Waiting for Reem to answer')
    expect(blockMenuSpec(shared({ share_peer_status: 'declined' }), { sharedName: 'Reem' })[0].label).toBe('Reem can’t go')
  })
  it('menu B (right-click): Accept for a proposal, and the same two delete rows', () => {
    const k = blockMenuSpec(shared(), { mode: 'menu', sharedName: 'Reem' }).map((r) => r.key)
    expect(k.slice(-2)).toEqual(['removemine', 'deleteboth'])
    expect(blockMenuSpec(shared({ share_status: 'invited' }), { mode: 'menu' }).map((r) => r.key)).toContain('accept')
  })
  it('an ordinary event is as it was (Private, Repeat, Delete)', () => {
    const k = keys(block({ type: 'event' }))
    expect(k).toContain('private')
    expect(k).toContain('repeat')
    expect(k.at(-1)).toBe('delete')
  })
})

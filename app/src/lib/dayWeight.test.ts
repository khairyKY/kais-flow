import { describe, expect, it } from 'vitest'
import { zoneToIso } from '../features/calendar/eventTime'
import { expandEvents } from '../features/calendar/series'
import { dayWeight, type DayWeightEvent, type DayWeightTask } from './dayWeight'
import type { CalendarEvent } from './types'

const day = '2026-01-12'
const tomorrow = '2026-01-13'
const zone = 'Africa/Cairo'
const at = (time: string, key = day) => zoneToIso(key, time, zone)
const block = (start: string, end: string, fields: Partial<DayWeightEvent> = {}): DayWeightEvent => ({
  starts_at: at(start), ends_at: at(end), all_day: false, ...fields,
})
const task = (id: string, duration_min: number | null): DayWeightTask => ({ id, duration_min })
const score = (events: DayWeightEvent[] = [], tasks: DayWeightTask[] = [], now?: string) =>
  dayWeight(day, events, tasks, { zone, now: now ? new Date(at(now)) : undefined })

describe('dayWeight', () => {
  it('uses the counted Time slot first, adds only overflow and ignores an old or Free occurrence', () => {
    const slot = block('09:00', '11:00', { id: 'occurrence', seriesId: 'slot', type: 'time_block' })
    const held = { ...task('held', 60), slot_id: 'slot', slot_date: day, scheduled_start: slot.starts_at }
    const another = { ...held, id: 'second', duration_min: 90 }
    expect(score([slot], [held], '08:00')).toMatchObject({ booked: 120, left: 120 })
    expect(score([slot], [held, another], '08:00')).toMatchObject({ booked: 150, left: 150 })
    expect(score([slot], [{ ...held, slot_date: tomorrow }]).booked).toBe(180)
    expect(score([{ ...slot, busy: false }], [held]).booked).toBe(60)
  })

  it('clamps a negative estimate without subtracting time from busy blocks', () => {
    expect(score([block('08:00', '18:30')], [task('broken estimate', -90)], '08:00'))
      .toMatchObject({ booked: 630, left: 630, grade: 'overloaded' })
  })

  it('matches both occurrences of one series and uses the full capacity of an overnight slot', () => {
    const morning = block('09:00', '10:00', { seriesId: 'series', type: 'time_block' })
    const afternoon = block('16:00', '17:00', { ...morning, starts_at: at('16:00'), ends_at: at('17:00') })
    const overnight = block('23:00', '00:00', { id: 'night', type: 'time_block', ends_at: at('01:00', tomorrow) })
    const held = (id: string, minutes: number, slot: DayWeightEvent) => ({
      ...task(id, minutes), slot_id: slot.seriesId ?? slot.id, slot_date: day, scheduled_start: slot.starts_at,
    })
    const occupants = [held('am', 30, morning), held('pm', 30, afternoon), held('late', 90, overnight)]
    expect(score([morning, afternoon, overnight], occupants).booked).toBe(180)
    expect(dayWeight(tomorrow, [overnight], [], { zone }).booked).toBe(60)
  })

  it('leaves unfinished slot work open when the remaining slot time cannot hold it', () => {
    const slot = block('09:00', '11:00', { id: 'slot', type: 'time_block' })
    const held = { ...task('held', 60), slot_id: slot.id, slot_date: day, scheduled_start: slot.starts_at }
    expect(score([slot], [held], '10:45')).toMatchObject({ booked: 120, left: 60 })
    expect(score([slot], [held], '12:00')).toMatchObject({ booked: 120, left: 60 })
  })

  it('counts the first hour when midnight itself repeats in Amman', () => {
    const event = block('00:00', '01:00', { starts_at: '2021-10-28T21:00:00Z', ends_at: '2021-10-28T22:00:00Z' })
    expect(dayWeight('2021-10-29', [event], [], { zone: 'Asia/Amman' }).booked).toBe(60)
  })
  it('scores an empty day and exposes capacity only with a matching now', () => {
    const empty = { booked: 0, guessed: 0, grade: 'manageable', reasons: { examToday: false, examTomorrow: false } }
    expect(score()).toEqual(empty)
    expect(score([], [], '08:00')).toEqual({ ...empty, left: 0, free: 900, over: 0 })
  })

  it('counts both daytime and evening blocks toward the whole-day grade', () => {
    expect(score([block('09:00', '17:30'), block('18:00', '23:00')], [], '08:00')).toMatchObject({
      booked: 810, grade: 'overloaded', left: 810, free: 90, over: 0,
    })
  })

  it('counts an evening-only day, including work after the capacity cutoff', () => {
    expect(score([block('21:00', '23:30')], [], '20:00')).toMatchObject({ booked: 150, left: 150, free: 60, over: 0 })
  })

  it('takes the union of identical, nested and overlapping busy blocks', () => {
    const sixHours = block('09:00', '15:00')
    expect(score([sixHours, sixHours]).booked).toBe(360)
    expect(score([block('14:00', '16:00'), sixHours, block('11:00', '12:00')], [], '11:00')).toMatchObject({
      booked: 420, left: 300, free: 420,
    })
  })

  it('counts a missing estimate as 30 minutes only for a task without a scored block', () => {
    expect(score([block('10:00', '11:30', { task_id: 'placed' })], [task('placed', null), task('pick', null), task('estimate', 20)]))
      .toMatchObject({ booked: 140, guessed: 1 })
  })

  it('does not add an estimate again after its block has elapsed', () => {
    expect(score([block('10:00', '11:00', { task_id: 'placed' })], [task('placed', 90)], '12:00'))
      .toMatchObject({ booked: 60, left: 0, over: 0 })
  })

  it.each([
    ['deleted', { deleted_at: at('08:00') }], ['all-day', { all_day: true }],
    ['free', { busy: false }], ['sleep', { title: ' Sleep ' }],
  ])('ignores %s events for workload and capacity', (_name, fields) => {
    expect(score([block('19:00', '20:00', fields)], [], '18:00')).toMatchObject({ booked: 0, left: 0, free: 300 })
  })

  it.each(['Fajr', 'Dhuhr Prayer', 'Zuhr', 'Asr', 'Maghrib', 'Ishaa', 'Jumuah', 'Jumu’ah prayer', 'Jummah', 'صلاة الجمعة'])
    ('leaves %s out of the score', (title) => {
      expect(score([block('19:00', '20:00', { title })], [{ ...task('prayer', 20), title }], '18:00'))
        .toMatchObject({ booked: 0, left: 0, free: 300 })
    })

  it('scores an ordinary event whose title happens to mention a prayer', () => {
    expect(score([block('19:00', '20:00', { title: 'Dinner after Maghrib' })]).booked).toBe(60)
  })

  it('ignores deleted tasks and keeps tasks whose only block is free or on another day', () => {
    const events = [block('09:00', '10:00', { task_id: 'free', busy: false }), block('09:00', '10:00', {
      task_id: 'later', starts_at: at('09:00', tomorrow), ends_at: at('10:00', tomorrow),
    })]
    expect(score(events, [task('free', 25), task('later', 45), { ...task('deleted', 120), deleted_at: at('08:00') }]))
      .toMatchObject({ booked: 70, guessed: 0 })
  })

  it.each([[420, 'manageable'], [421, 'heavy'], [600, 'heavy'], [601, 'overloaded']])('grades %i minutes as %s', (minutes, grade) => {
    expect(score([], [task('pick', minutes)]).grade).toBe(grade)
  })

  it('keeps finished tasks in the grade while shrinking the work left', () => {
    const events = [block('14:00', '19:00', { task_id: 'placed' })]
    const tasks = [task('placed', 30), task('loose', 160)]
    expect(score(events, tasks, '13:00')).toMatchObject({ booked: 460, grade: 'heavy', left: 460, free: 300 })
    expect(score(events, tasks.map((t) => ({ ...t, completed_at: at('12:55') })), '13:00'))
      .toMatchObject({ booked: 460, grade: 'heavy', left: 0, free: 300 })
  })

  it('counts unplaced work against actual free minutes from now to a custom day end', () => {
    const events = [block('16:30', '17:15'), block('18:30', '20:00')]
    const options = { zone, now: new Date(at('17:00')), dayEnd: '19:00' }
    expect(dayWeight(day, events, [task('loose', 90)], options)).toMatchObject({ left: 195, free: 75, over: 15 })
    expect(dayWeight(day, events, [task('loose', 75)], options).over).toBe(0)
  })

  it('keeps unscheduled work left after the day end when free capacity is zero', () => {
    expect(score([], [task('loose', 45)], '23:15')).toMatchObject({ left: 45, free: 0, over: 45 })
  })

  it.each(['Physics Exam', 'The final', 'Finals: calculus', 'MATH MIDTERM', 'امتحان الرياضيات', 'Digital Design Final', 'Final exam', 'الامتحانات النهائية', 'جدول الاختبارات'])
    ('treats a timed event called %s as an exam', (title) => {
      expect(score([block('13:00', '14:00', { title })])).toMatchObject({
        booked: 60, grade: 'heavy', reasons: { examToday: true, examTomorrow: false },
      })
    })

  it('finds an all-day exam by its calendar date even if marked free', () => {
    const final = block('00:00', '00:00', { title: 'Final', all_day: true, busy: false, starts_at: `${day}T00:00:00Z`, ends_at: `${tomorrow}T00:00:00Z` })
    expect(dayWeight(day, [final], [], { zone: 'America/New_York' })).toMatchObject({
      booked: 0, grade: 'heavy', reasons: { examToday: true, examTomorrow: false },
    })
  })

  it.each(['Quiz', 'Examination', 'Quarterfinal', 'Study for the final', 'Exam prep', 'Revise for exam',
    'Final revision', 'Exam review', 'Practice midterm', 'Register for the exam',
    'Final project report', 'Final presentation', 'Final interview', 'Final draft', 'Final version', 'Final touches', 'Mock exam', 'Exam results'])('does not classify %s as an exam', (title) => {
    expect(score([block('13:00', '14:00', { title })]).reasons.examToday).toBe(false)
  })

  it('an exam about a project is still an exam; a task block never is', () => {
    expect(score([block('13:00', '14:00', { title: 'Project management exam' })]).reasons.examToday).toBe(true)
    expect(score([block('13:00', '14:00', { title: 'Crypto final', task_id: 't' })]).reasons.examToday).toBe(false)
  })

  it('recognizes explicit exams alongside course words and skips preparation and final deliverables', () => {
    expect(score([block('13:00', '14:00', { title: 'Judicial Review Final Exam' })]).reasons.examToday).toBe(true)
    expect(score([block('13:00', '14:00', { title: 'Study Skills Final Exam' })]).reasons.examToday).toBe(true)
    for (const title of ['Final architectural design', 'Final Exam review sheet', 'Revise for the midterm']) {
      expect(score([block('13:00', '14:00', { title })]).reasons.examToday).toBe(false)
    }
  })

  it('ignores exam titles on tasks and deleted events', () => {
    expect(score([block('13:00', '14:00', { title: 'Exam', deleted_at: at('08:00') })], [{ ...task('pick', 30), title: 'Final' }]))
      .toMatchObject({ grade: 'manageable', reasons: { examToday: false, examTomorrow: false } })
  })

  it('raises only a day over seven hours before an exam and caps the grade at overloaded', () => {
    const final = block('13:00', '14:00', { title: 'Final', starts_at: at('13:00', tomorrow), ends_at: at('14:00', tomorrow) })
    expect(score([final], [task('pick', 420)])).toMatchObject({ grade: 'manageable', reasons: { examToday: false, examTomorrow: true } })
    expect(score([final], [task('pick', 421)]).grade).toBe('overloaded')
    expect(score([final], [task('pick', 601)]).grade).toBe('overloaded')
  })

  it('scores a future day using expanded recurring blocks for it and its exam the day after', () => {
    const series = { ...block('16:00', '17:30'), id: 'weekly', recurrence_rule: 'FREQ=DAILY' } as CalendarEvent
    const exam = { ...block('20:00', '21:00', { title: 'Midterm' }), id: 'exam', recurrence_rule: 'FREQ=DAILY;INTERVAL=2' } as CalendarEvent
    const events = expandEvents([series, exam], new Date(at('00:00', tomorrow)), new Date(at('00:00', '2026-01-15')), zone)
    expect(dayWeight(tomorrow, events, [], { zone, now: new Date(at('08:00')) })).toEqual({
      booked: 90, guessed: 0, grade: 'manageable', reasons: { examToday: false, examTomorrow: true },
    })
  })

  it('clips a busy block over midnight to its share of each day', () => {
    const overnight = block('23:15', '00:00', { ends_at: at('01:30', tomorrow) })
    expect(score([overnight]).booked).toBe(45)
    expect(dayWeight(tomorrow, [overnight], [], { zone }).booked).toBe(90)
  })

  it('does not count an exam ending at midnight on the following day', () => {
    const overnight = block('23:15', '00:00', { title: 'Exam', ends_at: at('00:00', tomorrow) })
    expect(score([overnight]).reasons).toEqual({ examToday: true, examTomorrow: false })
  })

  it('uses elapsed minutes across a spring-forward change', () => {
    const transition = '2026-03-08'
    const ny = 'America/New_York'
    const event = block('01:30', '03:30', { starts_at: zoneToIso(transition, '01:30', ny), ends_at: zoneToIso(transition, '03:30', ny) })
    expect(dayWeight(transition, [event], [], { zone: ny, now: new Date(zoneToIso(transition, '00:00', ny)) }))
      .toMatchObject({ booked: 60, left: 60, free: 21 * 60 })
  })

  it('counts both passes of a repeated hour on a fall-back day', () => {
    const event = block('01:00', '02:00', { starts_at: '2026-11-01T05:15:00Z', ends_at: '2026-11-01T06:45:00Z' })
    expect(dayWeight('2026-11-01', [event], [], { zone: 'America/New_York', now: new Date('2026-11-01T04:00:00Z') }))
      .toMatchObject({ booked: 90, left: 90, free: 22.5 * 60 })
  })

  it('uses each user’s zone to place the same instant on the right day', () => {
    const event = block('00:00', '00:00', { starts_at: at('00:00', tomorrow), ends_at: at('03:00', tomorrow) })
    expect(dayWeight(tomorrow, [event], [], { zone }).booked).toBe(180)
    expect(dayWeight(tomorrow, [event], [], { zone: 'America/New_York' }).booked).toBe(0)
  })
})

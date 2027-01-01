import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Capacitor } from '@capacitor/core'
import { digestNotice, reminderNotice } from '../../../../supabase/functions/notify/copy.ts'
import { appPlatform, nativeVerdict } from '../../lib/appUpdate'
import { blockers } from './plan'

// The iPhone app (ios.yml) shares android.ts, but its plugin throws on every channel call, as this stand-in does.
const missing = vi.hoisted(() => async () => {
  throw new Error('not implemented on ios')
})
const ln = vi.hoisted(() => ({
  checkPermissions: vi.fn(async () => ({ display: 'granted' })),
  registerActionTypes: vi.fn(async () => {}),
  schedule: vi.fn(async (_o: { notifications: unknown[] }) => ({ notifications: [] })),
  getPending: vi.fn(async () => ({ notifications: [] })),
  createChannel: missing,
  listChannels: missing,
  checkExactNotificationSetting: missing,
}))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: ln }))
const { exactAlarms, scheduleAndroid } = await import('./android')

const now = new Date('2026-10-03T05:00:00Z')
const notice = reminderNotice([{ id: 't1', title: 'Call', due_at: '2026-10-03T05:50:00Z' }], {}, now, 'Africa/Cairo')

beforeEach(() => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios')
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
})

describe('the iPhone app', () => {
  it('schedules reminders without Android channels, inside the iPhone’s 64', async () => {
    await scheduleAndroid(Array.from({ length: 100 }, (_, i) => ({ key: `k${i}`, at: now, notice })))
    expect(ln.schedule).toHaveBeenCalledOnce()
    expect(ln.schedule.mock.calls[0][0].notifications).toHaveLength(60)
    expect(await exactAlarms()).toBe(true)
  })
  it('keeps every button it was given, and only the quick ones work without opening the app', async () => {
    await scheduleAndroid([{ key: 'task', at: now, notice }])
    await scheduleAndroid([{ key: 'plan', at: now, notice: digestNotice(['a'], {}) }])
    const types = (ln.registerActionTypes.mock.lastCall as unknown as [{ types: { id: string; actions: { id: string; foreground?: boolean }[] }[] }])[0].types
    const quick = types.flatMap((t) => t.actions).filter((a) => !a.foreground).map((a) => a.id)
    expect(quick).toEqual(['done', 'snooze10', 'snooze60', 'tomorrow'])
    expect(types.flatMap((t) => t.actions).find((a) => a.id === 'plan')?.foreground).toBe(true)
  })
  it('is never offered the APK', () => {
    expect(appPlatform({} as Window)).toBe('ios')
    const apk = { name: 'kais-flow-v9.0.0.apk', browser_download_url: 'https://x/kais-flow-v9.0.0.apk' }
    expect(nativeVerdict({ tag_name: 'v9.0.0', assets: [apk] }, '1.6.9', 'ios')).toMatchObject({ kind: 'pending' })
  })
  it('sends a denied permission to the iPhone’s Settings', () => {
    expect(blockers({ channel: 'android', permission: 'denied', subscribed: false, ios: true }, { quiet_hours_on: false }, now, 'Africa/Cairo')[0]).toMatch(/iPhone’s Settings/)
  })
})

import { useEffect, useState } from 'react'
import { testNotice } from '../../../../supabase/functions/notify/copy.ts'
import { isCapacitorShell, isIOSShell } from '../../lib/platform'
import { appPlatform } from '../../lib/appUpdate'
import { isIOS } from '../../lib/iosPwa'
import { isTauri } from '../tray/native'
import { isPushSupported, sendTestNotification } from './api'
import { showLocal } from './local'
import type { DeviceChannel, DeviceState } from './plan'
import type { PushSubscriptionRow } from '../../lib/types'

// Settings → Notifications → Send a test notification (notify-fix, 2026-10-08): which way a
// notification reaches this device, what could stop it, and a test through that same way.

export function deviceChannel(): DeviceChannel {
  return isTauri() ? (appPlatform() === 'mac' ? 'mac' : 'windows') : isCapacitorShell() ? 'android' : 'web'
}

/** This browser's own push endpoint (getRegistration, not .ready — that never settles without a worker). */
async function thisEndpoint(): Promise<string | null> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    return (await registration?.pushManager?.getSubscription())?.endpoint ?? null
  } catch {
    return null
  }
}

export async function readDeviceState(subs: readonly PushSubscriptionRow[]): Promise<DeviceState> {
  const channel = deviceChannel()
  if (channel === 'windows' || channel === 'mac') return { channel, permission: 'granted', subscribed: false } // tray.rs toasts / banners; the OS's own switch is out of sight
  if (channel === 'android') {
    const a = await import('./android')
    return { channel, permission: await a.androidPermission(), subscribed: false, exact: await a.exactAlarms(), background: a.backgroundAllowed(), ios: isIOSShell() }
  }
  if (!isPushSupported() || typeof Notification === 'undefined') return { channel, permission: 'unsupported', subscribed: false }
  const endpoint = await thisEndpoint()
  const permission = Notification.permission === 'default' ? 'prompt' : Notification.permission
  return { channel, permission, subscribed: !!endpoint && subs.some((s) => s.endpoint === endpoint), ios: isIOS() }
}

/** Re-read on mount, whenever the stored devices change, and after `bump()` (a test or a subscribe). */
export function useDeviceState(subs: readonly PushSubscriptionRow[]): [DeviceState | null, () => void] {
  const [state, setState] = useState<DeviceState | null>(null)
  const [n, setN] = useState(0)
  const endpoints = subs.map((s) => s.endpoint).join(' ') // `subs` is a fresh [] each render while loading
  useEffect(() => {
    let live = true
    void readDeviceState(subs).then((s) => live && setState(s))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the endpoints, not the array
  }, [endpoints, n])
  // Back from Android's or the browser's own settings page: read again.
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && setN((x) => x + 1)
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  return [state, () => setN((x) => x + 1)]
}

/** Sends a test the way a real reminder reaches this device; resolves to what to tell the person. */
export async function testThisDevice(subs: readonly PushSubscriptionRow[]): Promise<string> {
  const channel = deviceChannel()
  if (channel === 'windows') {
    await showLocal(testNotice())
    return 'Sent — it should be in the corner of the screen. Nothing there? Check Windows Settings → System → Notifications → Kai’s Flow, and Do not disturb.'
  }
  if (channel === 'mac') {
    await showLocal({ ...testNotice(), actions: [{ action: 'open', title: 'Open' }] }) // one button, so there is something to look for
    // ponytail: the notice style (banner / alert) isn't readable from the app, so this line is always shown on a Mac.
    return 'Sent — it should be at the top right of the screen. Buttons show on hover; set Kai’s Flow to Alerts in System Settings › Notifications to keep them on screen. Nothing there? Check that screen, and Focus.'
  }
  if (channel === 'android') {
    const permission = await (await import('./android')).androidPermission(true)
    if (permission === 'denied') return `Not sent — notifications are off for Kai’s Flow in ${isIOSShell() ? 'the iPhone’s' : 'Android'} Settings.`
    if (permission !== 'granted') return 'Not sent — notifications weren’t allowed.'
    await showLocal(testNotice())
    return isIOSShell() ? 'Sent — swipe down from the top of the screen to see it.' : 'Sent — pull down the notification shade.'
  }
  if (subs.length === 0) return 'Not sent — no device is subscribed yet. Tap “Subscribe this device” first.'
  const result = await sendTestNotification()
  return `Sent to ${result.sent} device${result.sent === 1 ? '' : 's'}${result.pruned ? ` · ${result.pruned} old one${result.pruned === 1 ? '' : 's'} cleared` : ''}.`
}

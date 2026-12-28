import { useEffect, useState } from 'react'
import { apiFetch, getApiErrorMessage } from '../lib/api'
import { currentSubscription, pushSupported, subscribeThisDevice, unsubscribeThisDevice } from '../lib/push'
import { useToast } from './useToast'

export const PUSH_OFF_KEY = 'gem:push-off'

type PushStatus = 'checking' | 'unsupported' | 'blocked' | 'off' | 'on'

/** Notifications for the device in your hand, whatever other devices do. */
export function usePushDevice() {
  const toast = useToast()
  const [status, setStatus] = useState<PushStatus>('checking')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    const check = async () => {
      if (!pushSupported()) return 'unsupported'
      if (Notification.permission === 'denied') return 'blocked'
      return Notification.permission === 'granted' && (await currentSubscription()) ? 'on' : 'off'
    }
    const update = () => void check().then((next) => { if (current) setStatus(next) })
    update()
    // The permission may have been changed in the phone's settings meanwhile
    document.addEventListener('visibilitychange', update)
    return () => {
      current = false
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const run = async (work: () => Promise<PushStatus>) => {
    setBusy(true)
    try {
      setStatus(await work())
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Couldn't change notifications on this device"))
    } finally {
      setBusy(false)
    }
  }

  return {
    status,
    busy,
    /** Call straight from a tap: iOS only shows the permission question then. */
    turnOn: () => run(async () => {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off'
      const { vapidPublicKey } = await apiFetch<{ vapidPublicKey: string | null }>('/notifications/config')
      if (!vapidPublicKey) {
        toast.error("Push notifications aren't set up on the server")
        return 'off'
      }
      await subscribeThisDevice(vapidPublicKey)
      localStorage.removeItem(PUSH_OFF_KEY)
      toast.success('Notifications are on for this device')
      return 'on'
    }),
    turnOff: () => run(async () => {
      await unsubscribeThisDevice()
      localStorage.setItem(PUSH_OFF_KEY, '1')
      return 'off'
    }),
  }
}

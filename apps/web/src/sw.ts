/// <reference lib="webworker" />

import { cleanupOutdatedCaches, createHandlerBoundToURL, matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>
}

const OFFLINE_URL = '/offline.html'

// Everything the app needs is downloaded with it, so it opens instantly and offline.
// Photos aren't cached here: they're private, and the browser's own cache keeps them.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// Every page is the same shell, always the one that matches the cached scripts
const appShell = createHandlerBoundToURL('/index.html')
registerRoute(
  new NavigationRoute(
    async (options) => {
      try {
        return await appShell(options)
      } catch {
        return (await matchPrecache(OFFLINE_URL)) ?? Response.error()
      }
    },
    { denylist: [/^\/api\//, /^\/uploads\//] },
  ),
)

// A new version waits until the person says yes (see lib/serviceWorker.ts), so
// nobody loses what they're typing to a surprise reload
self.addEventListener('message', (event: ExtendableMessageEvent) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

self.addEventListener('activate', (event: ExtendableEvent) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      // Pages saved by older versions of this worker
      await Promise.all(keys.filter((key) => key.startsWith('gem-sw-')).map((key) => caches.delete(key)))
      await self.clients.claim()
    }),
  )
})

self.addEventListener('push', (event: PushEvent) => {
  const rawPayload = event.data?.text() ?? '{}'
  let payload: Record<string, unknown>

  try {
    payload = JSON.parse(rawPayload)
  } catch {
    payload = {}
  }

  const title =
    typeof payload.title === 'string' ? payload.title : 'GEM notification'
  const body =
    typeof payload.body === 'string'
      ? payload.body
      : 'You have a new update in GEM.'
  const url = typeof payload.url === 'string' ? payload.url : undefined
  const eventId = typeof payload.eventId === 'string' ? payload.eventId : undefined

  const tag = typeof payload.tag === 'string' ? payload.tag : undefined

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/badge-96.png',
        // One notification per chat or event instead of a pile; each new one still alerts
        ...(tag ? { tag, renotify: true } : {}),
        data: {
          url: url ?? (eventId ? `/events/${eventId}` : '/'),
        },
      } as NotificationOptions),
      typeof payload.unread === 'number' && 'setAppBadge' in self.navigator
        ? self.navigator.setAppBadge(payload.unread).catch(() => {})
        : undefined,
    ]),
  )
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()

  const notificationData = event.notification.data as { url?: string } | undefined
  const targetPath = notificationData?.url ?? '/'
  const targetUrl = new URL(targetPath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      if (clients.length > 0) {
        const client = clients[0] as WindowClient
        if ('navigate' in client) await client.navigate(targetUrl)
        if ('focus' in client) return client.focus()
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl)
    })
  )
})

export {}

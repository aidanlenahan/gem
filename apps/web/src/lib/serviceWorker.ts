type ServiceWorkerScriptType = 'classic' | 'module'

type ServiceWorkerCandidate = {
  url: string
  type: ServiceWorkerScriptType
  label: string
}

export function isJavaScriptMime(contentType: string) {
  const normalized = contentType.toLowerCase()
  return (
    normalized.includes('javascript') ||
    normalized.includes('ecmascript') ||
    normalized.includes('application/x-javascript')
  )
}

export async function candidateLooksValidScript(url: string) {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) {
    return {
      valid: false,
      reason: `HTTP ${response.status} ${response.statusText}`,
    }
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!isJavaScriptMime(contentType)) {
    return {
      valid: false,
      reason: `Expected JavaScript MIME but got '${contentType || 'unknown'}'`,
    }
  }

  return { valid: true, reason: '' }
}

export async function registerBestServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service worker API is not available in this browser.')
  }

  if (import.meta.env.PROD) {
    const registrations = await navigator.serviceWorker.getRegistrations()
    await Promise.all(
      registrations.map(async (registration) => {
        const scriptUrl = registration.active?.scriptURL ?? registration.installing?.scriptURL ?? registration.waiting?.scriptURL ?? ''
        if (scriptUrl.includes('/sw-dev.js') || scriptUrl.includes('/dev-sw.js')) {
          await registration.unregister()
        }
      }),
    )
  }

  const candidates: ServiceWorkerCandidate[] = import.meta.env.PROD
    ? [
        {
          url: '/sw.js',
          type: 'classic',
          label: 'classic production worker',
        },
        {
          url: '/sw.js',
          type: 'module',
          label: 'module production worker',
        },
      ]
    : [
        {
          // public/ static file — Vite always serves this as text/javascript,
          // no vite-plugin-pwa compilation required, no Host-header blocking.
          url: '/sw-dev.js',
          type: 'classic',
          label: 'public static dev worker',
        },
        {
          url: '/dev-sw.js?dev-sw',
          type: 'module',
          label: 'vite-pwa dev worker',
        },
        {
          url: '/sw.js',
          type: 'classic',
          label: 'classic production worker',
        },
        {
          url: '/sw.js',
          type: 'module',
          label: 'module production worker',
        },
      ]

  const errors: string[] = []

  for (const candidate of candidates) {
    try {
      const probe = await candidateLooksValidScript(candidate.url)
      if (!probe.valid) {
        errors.push(`${candidate.label}: ${probe.reason}`)
        continue
      }

      return await navigator.serviceWorker.register(candidate.url, {
        scope: '/',
        type: candidate.type,
      })
    } catch (error) {
      const message = (error as Error).message || 'Unknown registration error'
      errors.push(`${candidate.label}: ${message}`)
    }
  }

  throw new Error(
    `Unable to register a valid service worker script. ${errors.join(' | ')}`
  )
}

let waiting: ServiceWorker | null = null
const listeners = new Set<() => void>()

/** For useSyncExternalStore: is a new version downloaded and ready to switch to? */
export const updateReady = {
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  get: () => waiting !== null,
}

/** Notices new versions, including while the installed app stays open for days. */
export function watchForUpdates(registration: ServiceWorkerRegistration) {
  const announce = (worker: ServiceWorker | null) => {
    // The very first install has nothing to update from
    if (!worker || !navigator.serviceWorker.controller) return
    waiting = worker
    listeners.forEach((listener) => listener())
  }
  announce(registration.waiting)
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') announce(worker)
    })
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => {})
  })
}

export function applyUpdate() {
  if (!waiting) return
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

import { io, Socket } from 'socket.io-client'
import { announceSessionExpired, refreshSession, resolveApiBaseUrl } from './api'

// Leaving one channel for another releases and re-acquires within a moment
const RELEASE_DELAY_MS = 5_000
// iOS freezes a hidden app, and its connection can be dead long before either side notices
const STALE_AFTER_HIDDEN_MS = 10_000

let _socket: Socket | null = null
let _refCount = 0
let _releaseTimer: ReturnType<typeof setTimeout> | null = null
let _hiddenAt: number | null = null

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    _hiddenAt = Date.now()
    return
  }
  const hiddenFor = _hiddenAt === null ? 0 : Date.now() - _hiddenAt
  _hiddenAt = null
  if (_socket && hiddenFor > STALE_AFTER_HIDDEN_MS) {
    _socket.disconnect()
    _socket.connect()
  }
}

/** The server refused or closed the connection, which isn't retried automatically. */
async function renewAndReconnect() {
  const socket = _socket
  // `active` means the client is already retrying, as it does after a network failure
  if (!socket || socket.active) return
  try {
    if (await refreshSession()) socket.connect()
    else announceSessionExpired()
  } catch {
    // Offline: the visibility and online handlers try again
  }
}

const reconnectWhenOnline = () => { if (_socket && !_socket.connected) _socket.connect() }

export function acquireSocket(): Socket {
  if (_releaseTimer) {
    clearTimeout(_releaseTimer)
    _releaseTimer = null
  }
  if (!_socket) {
    // VITE_API_BASE_URL is the canonical "which server" var set by deploy scripts
    // and takes priority. VITE_SOCKET_URL is the fallback for cases where the
    // socket server is on a different host than the REST API.
    const explicit = import.meta.env.VITE_API_BASE_URL
    const socketUrl =
      (explicit && explicit.startsWith('http') ? explicit : null) ??
      import.meta.env.VITE_SOCKET_URL ??
      resolveApiBaseUrl()
    _socket = io(socketUrl, {
      // withCredentials sends the HttpOnly auth cookie automatically.
      withCredentials: true,
      // Start with polling so the connection works behind Cloudflare (which
      // sometimes drops the WS upgrade), then upgrade to WebSocket when able.
      transports: ['polling', 'websocket'],
    })
    _socket.on('connect_error', renewAndReconnect)
    _socket.on('disconnect', (reason) => { if (reason === 'io server disconnect') void renewAndReconnect() })
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', reconnectWhenOnline)
  }
  _refCount++
  return _socket
}

export function releaseSocket(): void {
  _refCount = Math.max(0, _refCount - 1)
  if (_refCount > 0 || _releaseTimer) return
  _releaseTimer = setTimeout(() => {
    _releaseTimer = null
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('online', reconnectWhenOnline)
    _socket?.disconnect()
    _socket = null
  }, RELEASE_DELAY_MS)
}

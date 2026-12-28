// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const socket = vi.hoisted(() => {
  type Handler = (event?: unknown) => void
  const handlers = new Map<string, Set<Handler>>()
  return {
    connected: true,
    emitted: [] as Array<[string, unknown]>,
    emit(event: string, data?: unknown) { this.emitted.push([event, data]) },
    on: (event: string, fn: Handler) => { handlers.set(event, (handlers.get(event) ?? new Set()).add(fn)) },
    off: (event: string, fn: Handler) => { handlers.get(event)?.delete(fn) },
    receive: (event: string, data?: unknown) => handlers.get(event)?.forEach((fn) => fn(data)),
    connect: () => {},
  }
})
vi.mock('../lib/socket', () => ({ acquireSocket: () => socket, releaseSocket: () => {} }))

import { useChannelChat } from './useChat'

const me = { id: 'me', name: 'Me' }
type Sent = { clientId: string; content: string }
const sent = () => socket.emitted.filter(([e]) => e === 'channel:message:send').map(([, d]) => d as Sent)
const confirm = ({ clientId, content }: Sent) => socket.receive('channel:message:new', {
  id: `saved-${content}`, channelId: 'c1', userId: 'me', content, clientId, pinned: false, createdAt: new Date().toISOString(),
})

function setup() {
  const client = new QueryClient()
  return renderHook(() => useChannelChat('g1', 'c1', me), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result
}

describe('useChannelChat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    socket.emitted.length = 0
  })
  afterEach(() => vi.useRealTimers())

  it('keeps messages written before connecting and sends them in order', () => {
    const chat = setup()
    act(() => { chat.current.sendMessage('one'); chat.current.sendMessage('two') })
    expect(sent()).toEqual([])
    expect(chat.current.messages.map((m) => m.pending)).toEqual([true, true])

    act(() => socket.receive('joined:channel', { channelId: 'c1' }))
    expect(sent().map((m) => m.content)).toEqual(['one', 'two'])

    act(() => sent().forEach(confirm))
    expect(chat.current.messages.map((m) => [m.content, !!m.pending])).toEqual([['one', false], ['two', false]])
  })

  it('sends unanswered messages again after reconnecting', () => {
    const chat = setup()
    act(() => socket.receive('joined:channel', { channelId: 'c1' }))
    act(() => chat.current.sendMessage('hello'))
    act(() => socket.receive('disconnect'))
    act(() => { vi.advanceTimersByTime(20_000) })
    expect(chat.current.messages[0].failed).toBeFalsy()

    act(() => socket.receive('joined:channel', { channelId: 'c1' }))
    const [first, second] = sent()
    expect(second).toEqual(first)
  })

  it('waits and resends when the server says to slow down', () => {
    const chat = setup()
    act(() => socket.receive('joined:channel', { channelId: 'c1' }))
    act(() => chat.current.sendMessage('fast'))
    act(() => socket.receive('error', { code: 'RATE_LIMITED', message: 'Slow', retryAfterSeconds: 3, clientId: sent()[0].clientId }))
    expect(chat.current.lastError).toBeNull()
    expect(sent()).toHaveLength(1)
    act(() => { vi.advanceTimersByTime(3_300) })
    expect(sent()).toHaveLength(2)
  })

  it('marks a message failed when nothing comes back, and lets you retry', () => {
    const chat = setup()
    act(() => socket.receive('joined:channel', { channelId: 'c1' }))
    act(() => chat.current.sendMessage('lost'))
    act(() => { vi.advanceTimersByTime(8_000) })
    expect(chat.current.messages[0].failed).toBe(true)
    act(() => chat.current.retryMessage(chat.current.messages[0]))
    expect(chat.current.messages[0].failed).toBe(false)
    expect(sent()).toHaveLength(2)
  })

  it("ignores other channels' messages", () => {
    const chat = setup()
    act(() => socket.receive('channel:message:new', { id: 'x', channelId: 'other', userId: 'u', content: 'no' }))
    expect(chat.current.messages).toEqual([])
  })
})

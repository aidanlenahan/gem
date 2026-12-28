import { useCallback, useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import { useQueryClient } from '@tanstack/react-query'
import type { InfiniteData } from '@tanstack/react-query'
import { addReaction, removeReaction, type ChatEntry, type MessagePatch } from '../lib/chatMessages'
import { acquireSocket, releaseSocket } from '../lib/socket'
import { randomUUID } from '../lib/uuid'
import type { ChannelMessage, ChannelMessagesPage } from './useMessages'

export interface SocketError {
  code: string
  message: string
  retryAfterSeconds?: number
  clientId?: string
}

interface CurrentUser {
  id: string
  name: string
  avatarUrl?: string | null
}

type Outgoing = { clientId: string; content: string; replyToId: string | null }
type InChannel<T> = T & { channelId: string }

const SEND_TIMEOUT_MS = 8_000
const CONNECT_TIMEOUT_MS = 10_000
const TYPING_VISIBLE_MS = 3_000
const TYPING_IDLE_MS = 2_000

/**
 * One channel's live messages. Anything sent while offline waits in line and goes
 * out, in order, once the channel is joined again.
 */
export function useChannelChat(groupId: string, channelId: string, currentUser?: CurrentUser) {
  const qc = useQueryClient()
  const [messages, setMessages] = useState<ChatEntry[]>([])
  const [typing, setTyping] = useState<Array<{ userId: string; name: string }>>([])
  const [connected, setConnected] = useState(false)
  const [connectionFailed, setConnectionFailed] = useState(false)
  const [lastError, setLastError] = useState<SocketError | null>(null)
  const [removed, setRemoved] = useState(false)

  const socketRef = useRef<Socket | null>(null)
  const joinedRef = useRef(false)
  const outbox = useRef<Outgoing[]>([])
  /** Sent, but the server hasn't answered yet */
  const inFlight = useRef(new Map<string, { item: Outgoing; timer: ReturnType<typeof setTimeout> }>())
  /** Set while the server has asked us to slow down */
  const cooldown = useRef<ReturnType<typeof setTimeout> | null>(null)
  const typingIdle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const userRef = useRef(currentUser)
  useEffect(() => { userRef.current = currentUser }, [currentUser])

  const setFailed = useCallback((clientId: string, failed: boolean) => {
    setMessages((prev) => prev.map((m) => (m.pending && m.clientId === clientId ? { ...m, failed } : m)))
  }, [])

  const settle = useCallback((clientId: string) => {
    const sent = inFlight.current.get(clientId)
    if (sent) clearTimeout(sent.timer)
    inFlight.current.delete(clientId)
    return sent?.item
  }, [])

  const flush = useCallback(() => {
    if (!joinedRef.current || cooldown.current) return
    for (const item of outbox.current.splice(0)) {
      socketRef.current?.emit('channel:message:send', { channelId, ...item })
      const timer = setTimeout(() => {
        inFlight.current.delete(item.clientId)
        setFailed(item.clientId, true)
      }, SEND_TIMEOUT_MS)
      inFlight.current.set(item.clientId, { item, timer })
    }
  }, [channelId, setFailed])

  useEffect(() => {
    const socket = acquireSocket()
    socketRef.current = socket
    const sent = inFlight.current
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>()
    let joinedBefore = false

    setMessages([])
    setTyping([])
    setRemoved(false)
    setConnected(false)
    setConnectionFailed(false)
    outbox.current = []
    joinedRef.current = false

    const giveUp = setTimeout(() => { if (!joinedRef.current) setConnectionFailed(true) }, CONNECT_TIMEOUT_MS)

    const here = <T,>(handler: (event: T) => void) => (event: InChannel<T>) => {
      if (event.channelId === channelId) handler(event)
    }

    const patch = (messageId: string, change: MessagePatch) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? change(m) : m)))
      qc.setQueryData<InfiniteData<ChannelMessagesPage>>(['messages', 'channel', channelId], (old) => old && {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          messages: page.messages.map((m) => (m.id === messageId ? (change(m as ChatEntry) as ChannelMessage) : m)),
        })),
      })
    }

    const stoppedTyping = (userId: string) => {
      clearTimeout(typingTimers.get(userId))
      typingTimers.delete(userId)
      setTyping((prev) => prev.filter((t) => t.userId !== userId))
    }

    const reportViewing = () =>
      socket.emit('channel:viewing', { channelId, visible: document.visibilityState === 'visible' })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const on: Record<string, (event: any) => void> = {
      connect: () => socket.emit('join:channel', { channelId, groupId }),
      disconnect: () => {
        joinedRef.current = false
        setConnected(false)
        // No answer is coming for these. Sending one twice is fine: the server knows its clientId.
        outbox.current = [...[...sent.keys()].flatMap((id) => settle(id) ?? []), ...outbox.current]
      },
      'joined:channel': here(() => {
        joinedRef.current = true
        setConnected(true)
        setConnectionFailed(false)
        // Pick up whatever was said while we were away
        if (joinedBefore) void qc.invalidateQueries({ queryKey: ['messages', 'channel', channelId] })
        joinedBefore = true
        reportViewing()
        flush()
      }),
      'channel:message:new': here((msg: ChatEntry) => {
        if (msg.clientId) settle(msg.clientId)
        stoppedTyping(msg.userId)
        setMessages((prev) => [...prev.filter((m) => !(m.pending && msg.clientId && m.clientId === msg.clientId)), msg])
      }),
      'channel:message:deleted': here(({ messageId }: { messageId: string }) =>
        patch(messageId, (m) => ({ ...m, deleted: true, reactions: [] }))),
      'channel:message:edited': here((e: { messageId: string; content: string; updatedAt: string }) =>
        patch(e.messageId, (m) => ({ ...m, content: e.content, updatedAt: e.updatedAt }))),
      'channel:message:pinned': here((e: { messageId: string; pinned: boolean }) =>
        patch(e.messageId, (m) => ({ ...m, pinned: e.pinned }))),
      'channel:message:react': here((e: { messageId: string; userId: string; emoji: string }) =>
        patch(e.messageId, addReaction(e.userId, e.emoji))),
      'channel:message:unreact': here((e: { messageId: string; userId: string; emoji: string }) =>
        patch(e.messageId, removeReaction(e.userId, e.emoji))),
      'channel:typing:start': here(({ userId, name }: { userId: string; name: string }) => {
        setTyping((prev) => (prev.some((t) => t.userId === userId) ? prev : [...prev, { userId, name }]))
        clearTimeout(typingTimers.get(userId))
        typingTimers.set(userId, setTimeout(() => stoppedTyping(userId), TYPING_VISIBLE_MS))
      }),
      'channel:typing:stop': here(({ userId }: { userId: string }) => stoppedTyping(userId)),
      'channel:removed': here(() => {
        joinedRef.current = false
        setConnected(false)
        setRemoved(true)
      }),
      error: (err: SocketError) => {
        const item = err.clientId && settle(err.clientId)
        if (item && err.code === 'RATE_LIMITED') {
          // Typing fast isn't an error: send the rest as soon as the server allows
          outbox.current.push(item)
          cooldown.current ??= setTimeout(() => {
            cooldown.current = null
            flush()
          }, (err.retryAfterSeconds ?? 5) * 1000 + 250)
          return
        }
        setLastError(err)
        if (err.clientId) setFailed(err.clientId, true)
      },
    }
    for (const [event, handler] of Object.entries(on)) socket.on(event, handler)
    document.addEventListener('visibilitychange', reportViewing)
    if (socket.connected) socket.emit('join:channel', { channelId, groupId })

    return () => {
      clearTimeout(giveUp)
      for (const [event, handler] of Object.entries(on)) socket.off(event, handler)
      document.removeEventListener('visibilitychange', reportViewing)
      typingTimers.forEach((t) => clearTimeout(t))
      sent.forEach(({ timer }) => clearTimeout(timer))
      sent.clear()
      if (cooldown.current) clearTimeout(cooldown.current)
      cooldown.current = null
      if (typingIdle.current) clearTimeout(typingIdle.current)
      socket.emit('leave:channel', channelId)
      releaseSocket()
    }
  }, [groupId, channelId, qc, flush, settle, setFailed])

  const enqueue = useCallback((item: Outgoing) => {
    outbox.current.push(item)
    flush()
  }, [flush])

  const sendMessage = useCallback((content: string, replyTo?: ChannelMessage['replyTo']) => {
    const user = userRef.current
    if (!user) return
    setLastError(null)
    const clientId = randomUUID()
    setMessages((prev) => [...prev, {
      id: `pending-${clientId}`,
      clientId,
      userId: user.id,
      content,
      pinned: false,
      createdAt: new Date().toISOString(),
      user: { name: user.name, avatarUrl: user.avatarUrl },
      replyToId: replyTo?.id ?? null,
      replyTo: replyTo ?? null,
      pending: true,
    }])
    enqueue({ clientId, content, replyToId: replyTo?.id ?? null })
  }, [enqueue])

  const retryMessage = useCallback((message: ChatEntry) => {
    if (!message.clientId) return
    setFailed(message.clientId, false)
    enqueue({ clientId: message.clientId, content: message.content, replyToId: message.replyToId ?? null })
  }, [enqueue, setFailed])

  const discardMessage = useCallback((message: ChatEntry) => {
    setMessages((prev) => prev.filter((m) => m.id !== message.id))
  }, [])

  const stopTyping = useCallback(() => {
    if (!typingIdle.current) return
    clearTimeout(typingIdle.current)
    typingIdle.current = null
    socketRef.current?.emit('channel:typing:stop', channelId)
  }, [channelId])

  const sendTyping = useCallback(() => {
    if (!joinedRef.current) return
    socketRef.current?.emit('channel:typing:start', channelId)
    if (typingIdle.current) clearTimeout(typingIdle.current)
    typingIdle.current = setTimeout(stopTyping, TYPING_IDLE_MS)
  }, [channelId, stopTyping])

  const reconnect = useCallback(() => {
    setConnectionFailed(false)
    const socket = socketRef.current
    if (socket?.connected) socket.emit('join:channel', { channelId, groupId })
    else socket?.connect()
    setTimeout(() => { if (!joinedRef.current) setConnectionFailed(true) }, CONNECT_TIMEOUT_MS)
  }, [channelId, groupId])

  return {
    messages,
    typingUsers: typing,
    connected,
    connectionFailed,
    removed,
    lastError,
    reconnect,
    sendMessage,
    retryMessage,
    discardMessage,
    sendTyping,
    stopTyping,
  }
}

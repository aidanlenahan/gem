import type { ChannelMessage, ChannelMessagesPage } from '../hooks/useMessages'

/** A message on screen, whether it came from history, the live connection, or is still being sent. */
export type ChatEntry = Omit<ChannelMessage, 'user'> & {
  user?: { name: string; avatarUrl?: string | null }
  clientId?: string
  /** Not confirmed by the server yet */
  pending?: boolean
  failed?: boolean
  deleted?: boolean
}

export type MessagePatch = (message: ChatEntry) => ChatEntry

/** Pages arrive newest first, each oldest to newest; live messages follow them. */
export function mergeChannelMessages(pages: ChannelMessagesPage[], live: ChatEntry[]): ChatEntry[] {
  const history = [...pages].reverse().flatMap((page) => page.messages as ChatEntry[])
  const known = new Set(history.map((m) => m.id))
  const extra: ChatEntry[] = []
  const unsent: ChatEntry[] = []
  for (const message of live) {
    if (known.has(message.id)) continue
    known.add(message.id)
    ;(message.pending ? unsent : extra).push(message)
  }
  return [...history, ...extra, ...unsent]
}

export type ReactionGroup = { emoji: string; count: number; mine: boolean }

export function groupReactions(
  reactions: Array<{ userId: string; emoji: string }> | undefined,
  currentUserId: string | undefined,
): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup>()
  for (const { userId, emoji } of reactions ?? []) {
    const group = groups.get(emoji) ?? { emoji, count: 0, mine: false }
    group.count++
    if (userId === currentUserId) group.mine = true
    groups.set(emoji, group)
  }
  return [...groups.values()]
}

export const addReaction = (userId: string, emoji: string): MessagePatch => (m) =>
  m.reactions?.some((r) => r.userId === userId && r.emoji === emoji)
    ? m
    : { ...m, reactions: [...(m.reactions ?? []), { userId, emoji }] }

export const removeReaction = (userId: string, emoji: string): MessagePatch => (m) => ({
  ...m,
  reactions: (m.reactions ?? []).filter((r) => !(r.userId === userId && r.emoji === emoji)),
})

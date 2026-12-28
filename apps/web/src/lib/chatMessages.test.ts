import { describe, expect, it } from 'vitest'
import { addReaction, groupReactions, mergeChannelMessages, removeReaction, type ChatEntry } from './chatMessages'
import type { ChannelMessagesPage } from '../hooks/useMessages'

const message = (id: string, extra: Partial<ChatEntry> = {}): ChatEntry => ({
  id, userId: 'u1', content: id, pinned: false, createdAt: '2026-01-01T00:00:00Z', ...extra,
})
const page = (...ids: string[]) => ({ messages: ids.map((id) => message(id)) }) as unknown as ChannelMessagesPage

describe('mergeChannelMessages', () => {
  it('puts older pages first and unsent messages last, without repeats', () => {
    const live = [message('d'), message('pending-1', { pending: true }), message('e'), message('e')]
    expect(mergeChannelMessages([page('c', 'd'), page('a', 'b')], live).map((m) => m.id))
      .toEqual(['a', 'b', 'c', 'd', 'e', 'pending-1'])
  })
})

describe('reactions', () => {
  it('counts each emoji and marks your own', () => {
    const both = addReaction('u2', '👍')(addReaction('u1', '👍')(message('a')))
    expect(groupReactions(both.reactions, 'u1')).toEqual([{ emoji: '👍', count: 2, mine: true }])
    expect(groupReactions(removeReaction('u1', '👍')(both).reactions, 'u1')).toEqual([{ emoji: '👍', count: 1, mine: false }])
  })

  it('ignores the same reaction arriving twice', () => {
    const once = addReaction('u1', '👍')(message('a'))
    expect(addReaction('u1', '👍')(once)).toBe(once)
  })
})

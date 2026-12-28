import type { ReactNode } from 'react'
import Dialog from '../../components/Dialog'
import { CopyIcon, EditIcon, PinIcon, ReplyIcon, TrashIcon } from '../../components/icons'
import type { ChatEntry } from '../../lib/chatMessages'
import type { MessageActions } from './MessageRow'
import { QUICK_EMOJIS } from './quickEmojis'

/** Everything you can do with a message, opened by pressing and holding it. */
export default function MessageMenu({ message, own, canPin, currentUserId, actions, onCopy, onClose }: {
  message: ChatEntry
  own: boolean
  canPin: boolean
  currentUserId: string
  actions: MessageActions
  onCopy: (message: ChatEntry) => void
  onClose: () => void
}) {
  const item = (label: string, icon: ReactNode, run: (message: ChatEntry) => void, tone = 'text-gray-200') => (
    <button
      type="button"
      onClick={() => { onClose(); run(message) }}
      className={`flex items-center gap-3 w-full min-h-12 px-5 text-base text-left hover:bg-gray-800 active:bg-gray-800 ${tone}`}
    >
      {icon}
      {label}
    </button>
  )

  return (
    <Dialog variant="sheet" label="Message actions" onClose={onClose}>
      <div className="mx-auto mt-3 mb-2 w-10 h-1 rounded-full bg-gray-700" />
      <p className="px-5 pb-2 text-sm text-gray-500 truncate border-b border-gray-800">{message.content}</p>
      <div className="grid grid-cols-8 px-3 py-2 border-b border-gray-800">
        {QUICK_EMOJIS.map((emoji) => {
          const mine = message.reactions?.some((r) => r.emoji === emoji && r.userId === currentUserId)
          return (
            <button
              key={emoji}
              type="button"
              aria-pressed={!!mine}
              onClick={() => { onClose(); actions.react(message, emoji) }}
              className={`h-11 text-2xl rounded-xl active:scale-125 transition-transform ${mine ? 'bg-indigo-900/60' : ''}`}
            >
              {emoji}
            </button>
          )
        })}
      </div>
      <div className="py-1">
        {item('Reply', <ReplyIcon className="w-5 h-5 text-gray-400" />, actions.reply)}
        {item('Copy text', <CopyIcon className="w-5 h-5 text-gray-400" />, onCopy)}
        {own && item('Edit', <EditIcon className="w-5 h-5 text-gray-400" />, actions.startEdit)}
        {canPin && item(message.pinned ? 'Unpin' : 'Pin', <PinIcon className="w-5 h-5 text-gray-400" />, actions.pin)}
        {own && item('Delete', <TrashIcon className="w-5 h-5" />, actions.askDelete, 'text-red-400')}
      </div>
    </Dialog>
  )
}

import { memo, useState } from 'react'
import { Link } from 'react-router-dom'
import Avatar from '../../components/Avatar'
import { DotsIcon, EditIcon, PinIcon, ReplyIcon, SmileIcon, TrashIcon } from '../../components/icons'
import { useMessageGestures } from '../../hooks/useMessageGestures'
import { groupReactions, type ChatEntry } from '../../lib/chatMessages'
import { formatTime } from './formatTime'
import MessageContent, { type ChatMember, type ChatTag } from './MessageContent'
import { QUICK_EMOJIS } from './quickEmojis'

/** The parent keeps this object the same between renders, so typing never redraws the list. */
export interface MessageActions {
  reply: (message: ChatEntry) => void
  react: (message: ChatEntry, emoji: string) => void
  saveEdit: (message: ChatEntry, content: string) => Promise<boolean>
  startEdit: (message: ChatEntry) => void
  stopEdit: () => void
  pin: (message: ChatEntry) => void
  askDelete: (message: ChatEntry) => void
  openMenu: (message: ChatEntry) => void
  retry: (message: ChatEntry) => void
  discard: (message: ChatEntry) => void
}

interface MessageRowProps {
  message: ChatEntry
  /** Same person as the message above, moments later */
  grouped: boolean
  own: boolean
  username?: string | null
  currentUserId: string
  canPin: boolean
  editing: boolean
  members: ChatMember[]
  groupTags: ChatTag[]
  actions: MessageActions
}

const EDITED_AFTER_MS = 5_000

const HOVER_BUTTON = 'h-7 w-7 flex items-center justify-center rounded text-gray-500 hover:bg-gray-800 transition-colors'

const MessageRow = memo(function MessageRow({
  message, grouped, own, username, currentUserId, canPin, editing, members, groupTags, actions,
}: MessageRowProps) {
  const settled = !message.pending && !message.deleted
  const gestures = useMessageGestures({
    onReply: () => actions.reply(message),
    onHold: () => actions.openMenu(message),
    disabled: !settled || editing,
  })
  const name = message.user?.name ?? 'Unknown'
  const edited = !!message.updatedAt
    && new Date(message.updatedAt).getTime() - new Date(message.createdAt).getTime() > EDITED_AFTER_MS

  const avatar = grouped ? (
    <div className="w-8 shrink-0" />
  ) : username ? (
    <Link to={`/u/${username}`} className="shrink-0"><Avatar name={name} avatarUrl={message.user?.avatarUrl} size="sm" /></Link>
  ) : (
    <Avatar name={name} avatarUrl={message.user?.avatarUrl} size="sm" />
  )

  return (
    <div
      data-message-id={message.id}
      className={`flex items-end gap-2 ${grouped ? '' : 'mt-3'} ${own ? 'justify-end' : ''} ${message.pinned ? 'bg-amber-950/20 rounded-lg px-1' : ''}`}
    >
      {!own && avatar}
      <div className={`relative group/msg min-w-0 ${editing ? 'flex-1' : 'max-w-[min(75%,40rem)]'}`}>
        {!grouped && (
          <div className={`flex items-baseline gap-2 mb-0.5 ${own ? 'flex-row-reverse' : ''}`}>
            {!own && <span className="text-sm font-semibold text-white">{name}</span>}
            <span className="text-xs text-gray-500">{formatTime(message.createdAt)}</span>
            {message.pinned && <span className="text-amber-500" title="Pinned"><PinIcon className="w-3.5 h-3.5" /></span>}
          </div>
        )}

        {editing ? (
          <EditBox message={message} actions={actions} />
        ) : (
          <div className="relative">
            <span aria-hidden="true" className="absolute left-0 inset-y-0 flex items-center text-indigo-400" style={{ opacity: 'var(--reply, 0)' }}>
              <ReplyIcon className="w-5 h-5" />
            </span>
            <div
              {...gestures}
              className={`touch-pan-y relative rounded-2xl px-3 py-2 [@media(hover:none)]:select-none [-webkit-touch-callout:none] ${message.pending && !message.failed ? 'opacity-60' : ''} ${
                own ? 'bg-indigo-600 rounded-br-sm' : 'bg-gray-800 rounded-bl-sm'
              }`}
            >
              {settled && <HoverBar message={message} own={own} canPin={canPin} actions={actions} />}
              {message.replyTo && (
                <div className={`mb-1.5 pl-2 border-l-2 rounded text-xs py-1 pr-1 ${own ? 'border-indigo-300/60 bg-indigo-700/30' : 'border-indigo-500/60 bg-gray-700/50'}`}>
                  <p className={`font-semibold ${own ? 'text-indigo-200' : 'text-indigo-400'}`}>{message.replyTo.user.name}</p>
                  <p className={`truncate ${own ? 'text-indigo-100/70' : 'text-gray-400'}`}>{message.replyTo.content.slice(0, 100)}</p>
                </div>
              )}
              {message.deleted ? (
                <p className={`text-sm italic ${own ? 'text-indigo-200/60' : 'text-gray-500'}`}>This message was deleted.</p>
              ) : (
                <>
                  <MessageContent
                    content={message.content}
                    currentUserId={currentUserId}
                    members={members}
                    groupTags={groupTags}
                    className={`text-[15px] break-words whitespace-pre-wrap ${own ? 'text-white [&_a]:text-indigo-100' : 'text-gray-100 [&_a]:text-indigo-400'}`}
                  />
                  {edited && <span className={`text-xs ${own ? 'text-indigo-100/80' : 'text-gray-500'}`}>(edited)</span>}
                </>
              )}
            </div>
          </div>
        )}

        {message.failed ? (
          <p className="flex items-center justify-end gap-3 text-xs text-red-400" role="status">
            Not sent
            <button type="button" onClick={() => actions.retry(message)} className="min-h-8 underline">Try again</button>
            <button type="button" onClick={() => actions.discard(message)} className="min-h-8 underline">Delete</button>
          </p>
        ) : message.pending ? (
          <p className="text-xs mt-0.5 text-right text-gray-500">Sending…</p>
        ) : null}

        {!editing && (message.reactions?.length ?? 0) > 0 && (
          <div className={`flex flex-wrap gap-1 mt-1 ${own ? 'justify-end' : ''}`}>
            {groupReactions(message.reactions, currentUserId).map(({ emoji, count, mine }) => (
              <button
                key={emoji}
                type="button"
                onClick={() => actions.react(message, emoji)}
                aria-pressed={mine}
                aria-label={`${emoji} ${count}`}
                className={`flex items-center gap-1 text-sm min-h-8 px-2.5 rounded-full border transition-colors ${
                  mine
                    ? 'bg-indigo-900/50 border-indigo-600 text-indigo-300'
                    : 'bg-gray-800 border-gray-700 text-gray-400 hover:border-gray-500'
                }`}
              >
                <span>{emoji}</span>
                <span className="tabular-nums text-xs">{count}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {own && avatar}
    </div>
  )
})

export default MessageRow

/** For a mouse. Touch screens get the same actions by holding the message. */
function HoverBar({ message, own, canPin, actions }: { message: ChatEntry; own: boolean; canPin: boolean; actions: MessageActions }) {
  const [picking, setPicking] = useState(false)
  return (
    <div
      onMouseLeave={() => setPicking(false)}
      className="absolute bottom-full right-0 -mb-1 hidden group-hover/msg:flex group-focus-within/msg:flex [@media(hover:none)]:hidden! items-center gap-0.5 bg-gray-900 border border-gray-700 rounded-lg p-0.5 shadow-lg z-10"
    >
      {picking ? (
        QUICK_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => { setPicking(false); actions.react(message, emoji) }}
            className="h-7 w-7 text-lg leading-none hover:scale-125 transition-transform"
          >
            {emoji}
          </button>
        ))
      ) : (
        <>
          <button type="button" title="Reply" aria-label="Reply" onClick={() => actions.reply(message)} className={`${HOVER_BUTTON} hover:text-indigo-400`}><ReplyIcon /></button>
          <button type="button" title="React" aria-label="React" onClick={() => setPicking(true)} className={`${HOVER_BUTTON} hover:text-yellow-400`}><SmileIcon /></button>
          {own && <button type="button" title="Edit" aria-label="Edit message" onClick={() => actions.startEdit(message)} className={`${HOVER_BUTTON} hover:text-indigo-400`}><EditIcon /></button>}
          {canPin && (
            <button
              type="button"
              title={message.pinned ? 'Unpin' : 'Pin'}
              aria-label={message.pinned ? 'Unpin message' : 'Pin message'}
              onClick={() => actions.pin(message)}
              className={`${HOVER_BUTTON} hover:text-amber-400 ${message.pinned ? 'text-amber-400' : ''}`}
            >
              <PinIcon />
            </button>
          )}
          {own && <button type="button" title="Delete" aria-label="Delete message" onClick={() => actions.askDelete(message)} className={`${HOVER_BUTTON} hover:text-red-400`}><TrashIcon /></button>}
          <button type="button" title="More" aria-label="More actions" onClick={() => actions.openMenu(message)} className={`${HOVER_BUTTON} hover:text-gray-200`}><DotsIcon /></button>
        </>
      )}
    </div>
  )
}

function EditBox({ message, actions }: { message: ChatEntry; actions: MessageActions }) {
  const [value, setValue] = useState(message.content)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    const content = value.trim()
    if (!content || content === message.content) return actions.stopEdit()
    setSaving(true)
    if (await actions.saveEdit(message, content)) actions.stopEdit()
    else setSaving(false)
  }

  return (
    <div className="mt-0.5">
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void save() }
          if (e.key === 'Escape') actions.stopEdit()
        }}
        aria-label="Edit message"
        autoFocus
        rows={2}
        maxLength={2000}
        className="w-full bg-gray-800 border border-indigo-500 rounded-lg px-3 py-2 text-sm text-white resize-none focus:outline-none"
      />
      <div className="flex gap-2 mt-1">
        <button type="button" onClick={() => void save()} disabled={saving} className="min-h-9 px-3 text-sm bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg">
          Save
        </button>
        <button type="button" onClick={actions.stopEdit} className="min-h-9 px-3 text-sm text-gray-400 hover:text-white">Cancel</button>
        <span className="hidden [@media(hover:hover)]:block text-xs text-gray-600 self-center">Enter to save · Esc to cancel</span>
      </div>
    </div>
  )
}

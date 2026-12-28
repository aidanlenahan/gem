import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Ref, RefObject } from 'react'
import Avatar from '../../components/Avatar'
import { ReplyIcon, XIcon } from '../../components/icons'
import type { ChatEntry } from '../../lib/chatMessages'
import type { ChatMember, ChatTag } from './MessageContent'

interface ComposerProps {
  ref: Ref<HTMLFormElement>
  inputRef: RefObject<HTMLTextAreaElement | null>
  channelId: string
  channelName: string
  connected: boolean
  connectionFailed: boolean
  keyboardVisible: boolean
  members: ChatMember[]
  groupTags: ChatTag[]
  replyingTo: ChatEntry | null
  onCancelReply: () => void
  onReconnect: () => void
  onSend: (content: string) => void
  onTyping: () => void
  onStopTyping: () => void
}

const MAX_HEIGHT_PX = 160
const MAX_SUGGESTIONS = 8

const draftKey = (channelId: string) => `gem:draft:${channelId}`

function readDraft(channelId: string) {
  try { return sessionStorage.getItem(draftKey(channelId)) ?? '' } catch { return '' }
}

function writeDraft(channelId: string, text: string) {
  try {
    if (text) sessionStorage.setItem(draftKey(channelId), text)
    else sessionStorage.removeItem(draftKey(channelId))
  } catch { /* private mode: the draft just isn't kept */ }
}

type Suggestion = { key: string; insert: string; member?: ChatMember; tag?: ChatTag }

export default function Composer({
  ref, inputRef, channelId, channelName, connected, connectionFailed, keyboardVisible, members, groupTags,
  replyingTo, onCancelReply, onReconnect, onSend, onTyping, onStopTyping,
}: ComposerProps) {
  const [text, setText] = useState(() => readDraft(channelId))
  /** The @name or #tag being typed: where it starts and what's there so far */
  const [token, setToken] = useState<{ start: number; query: string } | null>(null)
  const [picked, setPicked] = useState(0)
  const caretRef = useRef<number | null>(null)

  useEffect(() => writeDraft(channelId, text), [channelId, text])

  // Grow with the text
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, MAX_HEIGHT_PX)}px`
    if (caretRef.current !== null) {
      el.setSelectionRange(caretRef.current, caretRef.current)
      caretRef.current = null
    }
  }, [text, inputRef])

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!token) return []
    const query = token.query.slice(1).toLowerCase()
    return token.query[0] === '@'
      ? members
          .filter((m) => m.status === 'active' && m.username?.toLowerCase().startsWith(query))
          .slice(0, MAX_SUGGESTIONS)
          .map((member) => ({ key: member.userId, insert: `@${member.username}`, member }))
      : groupTags
          .filter((t) => t.name.toLowerCase().startsWith(query))
          .slice(0, MAX_SUGGESTIONS)
          .map((tag) => ({ key: tag.id, insert: `#${tag.name}`, tag }))
  }, [token, members, groupTags])

  const accept = ({ insert }: Suggestion) => {
    if (!token) return
    caretRef.current = token.start + insert.length + 1
    setText(`${text.slice(0, token.start)}${insert} ${text.slice(token.start + token.query.length)}`)
    setToken(null)
    inputRef.current?.focus()
  }

  const send = () => {
    const content = text.trim()
    if (!content) return
    onSend(content)
    setText('')
    setToken(null)
    onStopTyping()
    inputRef.current?.focus()
  }

  return (
    <form
      ref={ref}
      onSubmit={(e) => { e.preventDefault(); send() }}
      className="absolute bottom-0 inset-x-0 z-20 border-t border-gray-800 bg-gray-950 touch-none"
    >
      {replyingTo && (
        <div className="flex items-center gap-2 pl-4 pr-1 border-b border-gray-800 bg-gray-900/60">
          <ReplyIcon className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="text-xs text-indigo-400 shrink-0">Replying to <strong>{replyingTo.user?.name ?? 'Unknown'}</strong></span>
          <span className="flex-1 truncate text-xs text-gray-500">{replyingTo.content.slice(0, 80)}</span>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={onCancelReply}
            className="h-11 w-11 flex items-center justify-center text-gray-500 hover:text-white shrink-0"
            aria-label="Cancel reply"
          >
            <XIcon />
          </button>
        </div>
      )}
      <div className="px-3 pt-2" style={{ paddingBottom: keyboardVisible ? 8 : 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="relative flex items-end gap-2">
          {suggestions.length > 0 && (
            <div role="listbox" aria-label="Suggestions" className="absolute bottom-full inset-x-0 mb-1 max-h-60 overflow-y-auto overscroll-contain bg-gray-800 border border-gray-700 rounded-xl shadow-xl z-50">
              {suggestions.map((s, i) => (
                <button
                  key={s.key}
                  type="button"
                  role="option"
                  aria-selected={i === picked}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => accept(s)}
                  className={`w-full min-h-11 flex items-center gap-2 px-3 text-sm text-left ${i === picked ? 'bg-gray-700' : 'hover:bg-gray-700/50'}`}
                >
                  {s.member && <Avatar name={s.member.name} avatarUrl={s.member.avatarUrl} size="sm" />}
                  {s.tag?.color && <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.tag.color }} />}
                  <span className={`font-medium ${s.tag ? 'text-emerald-400' : 'text-white'}`}>{s.insert}</span>
                  <span className="text-gray-400 text-xs truncate">{s.member?.name ?? 'notify tag subscribers'}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex-1 min-w-0">
            {connectionFailed && (
              <button type="button" onClick={onReconnect} className="min-h-9 text-sm text-red-400 hover:text-red-300">
                Can't connect. Tap to try again
              </button>
            )}
            <textarea
              ref={inputRef}
              value={text}
              rows={1}
              maxLength={2000}
              enterKeyHint="enter"
              aria-label={`Message #${channelName}`}
              placeholder={connected ? `Message #${channelName}` : 'Connecting…'}
              onBlur={onStopTyping}
              onChange={(e) => {
                const value = e.target.value
                setText(value)
                if (value) onTyping()
                const before = value.slice(0, e.target.selectionStart ?? value.length)
                const query = /(?:^|\s)([@#][\w.-]*)$/.exec(before)?.[1]
                setToken(query ? { start: before.length - query.length, query } : null)
                setPicked(0)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (suggestions.length > 0) {
                  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
                  if (step) {
                    e.preventDefault()
                    setPicked((i) => (i + step + suggestions.length) % suggestions.length)
                    return
                  }
                  if (e.key === 'Escape') { e.preventDefault(); setToken(null); return }
                  if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); accept(suggestions[picked]); return }
                }
                // On a phone, return makes a new line and the button sends
                if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(hover: hover)').matches) {
                  e.preventDefault()
                  send()
                }
              }}
              className="block w-full bg-gray-800 border border-gray-700 rounded-2xl px-4 py-2.5 text-white placeholder-gray-500 resize-none overflow-y-auto overscroll-contain focus:outline-none focus:ring-2 focus:ring-indigo-500 text-base lg:text-sm touch-pan-y"
            />
          </div>
          <button
            type="submit"
            // Keeps the keyboard open between messages
            onPointerDown={(e) => e.preventDefault()}
            disabled={!text.trim()}
            className="h-11 px-4 shrink-0 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-2xl text-sm font-medium transition-colors"
          >
            Send
          </button>
        </div>
        <p className="hidden [@media(hover:hover)]:block text-xs text-gray-600 mt-1">Enter to send · Shift+Enter for new line</p>
      </div>
    </form>
  )
}

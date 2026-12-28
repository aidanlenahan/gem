import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ConfirmDialog } from '../components/Dialog'
import { ChevronDownIcon, ChevronLeftIcon, LockIcon, PeopleIcon, PinIcon, XIcon } from '../components/icons'
import NotificationBell from '../components/NotificationBell'
import PageToolbar from '../components/PageToolbar'
import Spinner from '../components/Spinner'
import { useChannelChat } from '../hooks/useChat'
import {
  useDeleteMessage, useEditMessage, useGroupChannels, useGroupMembers, useGroupTags, useMarkChannelRead,
  usePinMessage, useToggleReaction,
} from '../hooks/useGroups'
import { useChannelMessages } from '../hooks/useMessages'
import { useKeyboardVisible, useNoStrayPanning } from '../hooks/useMobile'
import { useToast } from '../hooks/useToast'
import { getApiErrorMessage } from '../lib/api'
import { mergeChannelMessages, type ChatEntry } from '../lib/chatMessages'
import { useAuthStore } from '../stores/authStore'
import { ChannelMembers, ChannelSettings, CreateChannelDialog, PinnedMessages } from './channel/ChannelDialogs'
import ChannelList from './channel/ChannelList'
import Composer from './channel/Composer'
import MessageMenu from './channel/MessageMenu'
import MessageRow, { type MessageActions } from './channel/MessageRow'

const GROUP_WITHIN_MS = 5 * 60 * 1000
const NEAR_BOTTOM_PX = 100
const HINT_KEY = 'gem:chat-hint-seen'

const NONE: never[] = []

type OpenDialog =
  | { kind: 'create' | 'members' | 'pinned' }
  | { kind: 'settings'; channelId: string }
  | { kind: 'menu' | 'delete'; messageId: string }
  | null

/** Starts fresh for every channel, so nothing carries over from the last one. */
export default function ChannelPage() {
  const { groupId, channelId } = useParams<{ groupId: string; channelId: string }>()
  return <Channel key={channelId} groupId={groupId!} channelId={channelId!} />
}

function useMeasuredHeight<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null)
  const [height, setHeight] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setHeight(el.offsetHeight)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])
  return [ref, height] as const
}

function Channel({ groupId, channelId }: { groupId: string; channelId: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const user = useAuthStore((s) => s.user)
  const userId = user?.id ?? ''

  const { data: channelsData } = useGroupChannels(groupId)
  const { data: membersData } = useGroupMembers(groupId)
  const { data: tagsData } = useGroupTags(groupId)
  const members = membersData?.members ?? NONE
  const groupTags = tagsData?.tags ?? NONE
  const channel = channelsData?.channels.find((c) => c.id === channelId)
  const channelName = channel?.name ?? 'channel'
  const isAdmin = channelsData?.myRole === 'owner' || channelsData?.myRole === 'admin'
  const channels = useMemo(
    () => [...(channelsData?.channels ?? [])].sort((a, b) => Number(!!b.isGeneral) - Number(!!a.isGeneral)),
    [channelsData],
  )

  const history = useChannelMessages(groupId, channelId)
  const chat = useChannelChat(groupId, channelId, user ?? undefined)
  const { sendMessage, retryMessage, discardMessage, lastError, removed } = chat
  const messages = useMemo(
    () => mergeChannelMessages(history.data?.pages ?? NONE, chat.messages),
    [history.data, chat.messages],
  )
  const pinned = useMemo(() => messages.filter((m) => m.pinned && !m.deleted), [messages])
  const usernames = useMemo(() => new Map(members.map((m) => [m.userId, m.username])), [members])

  const [replyingTo, setReplyingTo] = useState<ChatEntry | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [showHint, setShowHint] = useState(
    () => window.matchMedia('(hover: none)').matches && !localStorage.getItem(HINT_KEY),
  )

  const keyboardVisible = useKeyboardVisible()
  useNoStrayPanning()
  const [headerRef, headerHeight] = useMeasuredHeight<HTMLElement>(56)
  const [composerRef, composerHeight] = useMeasuredHeight<HTMLFormElement>(72)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!channel?.name) return
    document.title = `#${channel.name} — GEM`
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [channel?.name])

  useEffect(() => { if (lastError) toast.error(lastError.message) }, [lastError, toast])

  useEffect(() => {
    if (!removed) return
    toast.info("You're no longer in that channel")
    navigate(`/groups/${groupId}`, { replace: true })
  }, [removed, groupId, navigate, toast])

  // Read as long as it's on screen: now, whenever something arrives, and on coming back
  const { mutate: markRead } = useMarkChannelRead(groupId)
  const lastMessage = messages[messages.length - 1]
  const lastSettledId = messages.findLast((m) => !m.pending)?.id
  useEffect(() => {
    const read = () => { if (document.visibilityState === 'visible') markRead(channelId) }
    const soon = setTimeout(read, 300)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearTimeout(soon)
      document.removeEventListener('visibilitychange', read)
    }
  }, [channelId, lastSettledId, markRead])

  // --- Scrolling: stay at the newest message unless the reader has scrolled up ---
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const restoreFromBottom = useRef<number | null>(null)
  const [showNewPill, setShowNewPill] = useState(false)

  const pin = useCallback(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  // The keyboard, the reply bar, photos and new messages all change these sizes
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => { if (atBottom.current) pin() })
    if (scroller.current) observer.observe(scroller.current)
    if (content.current) observer.observe(content.current)
    return () => observer.disconnect()
  }, [pin])

  // Older messages are added above, so keep the same distance from the bottom
  const pageCount = history.data?.pages.length ?? 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || restoreFromBottom.current === null) return
    el.scrollTop = el.scrollHeight - restoreFromBottom.current
    restoreFromBottom.current = null
  }, [pageCount])

  const loadOlder = () => {
    const el = scroller.current
    if (el) restoreFromBottom.current = el.scrollHeight - el.scrollTop
    void history.fetchNextPage()
  }

  const seenLastId = useRef<string | undefined>(undefined)
  const lastIsMine = lastMessage?.userId === userId
  useLayoutEffect(() => {
    const isNew = seenLastId.current !== undefined && seenLastId.current !== lastMessage?.id
    seenLastId.current = lastMessage?.id
    if (atBottom.current || (isNew && lastIsMine)) {
      atBottom.current = true
      pin()
    } else if (isNew) {
      setShowNewPill(true)
    }
  }, [lastMessage?.id, lastIsMine, pin])

  // --- Message actions ---
  const { mutateAsync: editMessage } = useEditMessage(groupId, channelId)
  const { mutate: deleteMessage } = useDeleteMessage(groupId, channelId)
  const { mutate: pinMessage } = usePinMessage(groupId, channelId)
  const { mutate: toggleReaction } = useToggleReaction(groupId, channelId)

  const actions = useMemo<MessageActions>(() => {
    const failed = (what: string) => (err: unknown) => toast.error(getApiErrorMessage(err, `Failed to ${what}`))
    return {
      reply: (m) => {
        setReplyingTo(m)
        inputRef.current?.focus()
      },
      react: (m, emoji) => toggleReaction({ messageId: m.id, emoji }, { onError: failed('react') }),
      startEdit: (m) => setEditingId(m.id),
      stopEdit: () => setEditingId(null),
      saveEdit: (m, text) => editMessage({ messageId: m.id, content: text }).then(
        () => true,
        (err) => { failed('edit message')(err); return false },
      ),
      pin: (m) => pinMessage(m.id, { onError: failed('pin message') }),
      askDelete: (m) => setDialog({ kind: 'delete', messageId: m.id }),
      openMenu: (m) => {
        setDialog({ kind: 'menu', messageId: m.id })
        setShowHint(false)
        localStorage.setItem(HINT_KEY, '1')
      },
      retry: retryMessage,
      discard: discardMessage,
    }
  }, [toast, toggleReaction, editMessage, pinMessage, retryMessage, discardMessage])

  const copy = (m: ChatEntry) => {
    navigator.clipboard.writeText(m.content).then(
      () => toast.success('Copied'),
      () => toast.error("Couldn't copy"),
    )
  }

  const send = (text: string) => {
    sendMessage(text, replyingTo && {
      id: replyingTo.id,
      content: replyingTo.content,
      user: { id: replyingTo.userId, name: replyingTo.user?.name ?? 'Unknown' },
    })
    setReplyingTo(null)
  }

  const closeDialog = () => setDialog(null)
  const closeDrawer = () => setDrawerOpen(false)
  const dialogMessage = dialog && 'messageId' in dialog ? messages.find((m) => m.id === dialog.messageId) : undefined
  const settingsChannel = dialog?.kind === 'settings' ? channels.find((c) => c.id === dialog.channelId) : undefined

  const listProps = {
    channels, groupId, channelId,
    canManage: isAdmin,
    onCreate: () => { closeDrawer(); setDialog({ kind: 'create' }) },
    onManage: (id: string) => { closeDrawer(); setDialog({ kind: 'settings', channelId: id }) },
  }

  const typingNames = chat.typingUsers.map((t) => t.name)

  return (
    <div className="flex h-full overflow-hidden">
      <aside className="hidden lg:flex flex-col w-52 shrink-0 bg-gray-900 border-r border-gray-800 overflow-y-auto">
        <ChannelList {...listProps} />
      </aside>

      {drawerOpen && <div className="lg:hidden fixed inset-0 z-40 bg-black/60" onClick={closeDrawer} aria-hidden="true" />}
      <aside
        inert={!drawerOpen}
        className={`lg:hidden fixed inset-y-0 left-0 z-50 flex flex-col w-72 max-w-[85vw] pt-safe pb-safe bg-gray-900 border-r border-gray-800 overflow-y-auto overscroll-contain transition-transform duration-200 ${drawerOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <ChannelList
          {...listProps}
          onNavigate={closeDrawer}
          trailing={
            <button type="button" onClick={closeDrawer} aria-label="Close" className="h-11 w-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-white">
              <XIcon className="w-5 h-5" />
            </button>
          }
        />
      </aside>

      {/* Header and composer are pinned over the list, so iOS never resizes them when the keyboard opens */}
      <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-gray-950">
        <header ref={headerRef} className="absolute top-0 inset-x-0 z-20 flex items-center gap-1 lg:gap-3 px-1 lg:px-4 py-1 border-b border-gray-800 bg-gray-950 touch-none">
          <Link to={`/groups/${groupId}`} aria-label="Back to group" className="lg:hidden h-11 w-11 shrink-0 flex items-center justify-center rounded-lg text-gray-300 hover:text-white">
            <ChevronLeftIcon className="w-6 h-6" />
          </Link>
          <h1 className="min-w-0 text-base! font-sans! m-0!">
            <button type="button" onClick={() => setDrawerOpen(true)} aria-label={`#${channelName}, switch channel`} className="lg:hidden max-w-full min-h-11 flex items-center gap-1 font-semibold text-white">
              {channel?.isInviteOnly ? <LockIcon className="w-4 h-4 text-gray-500 shrink-0" /> : <span className="text-gray-400">#</span>}
              <span className="truncate">{channelName}</span>
              <ChevronDownIcon className="w-4 h-4 text-gray-500 shrink-0" />
            </button>
            <span className="hidden lg:flex items-center gap-1 font-semibold text-white">
              {channel?.isInviteOnly ? <LockIcon className="w-4 h-4 text-gray-500 shrink-0" /> : <span className="text-gray-400">#</span>}
              {isAdmin
                ? <button type="button" title="Channel settings" onClick={() => setDialog({ kind: 'settings', channelId })} className="truncate hover:text-gray-300">{channelName}</button>
                : <span className="truncate">{channelName}</span>}
            </span>
          </h1>
          <div className="ml-auto flex items-center shrink-0">
            {channel?.isInviteOnly && channel.isSubscribed && (
              <button type="button" onClick={() => setDialog({ kind: 'members' })} aria-label={`${channel.subscriberCount} members`} className="min-h-11 min-w-11 px-2 flex items-center justify-center gap-1 text-xs text-gray-400 hover:text-gray-200">
                <PeopleIcon />{channel.subscriberCount}
              </button>
            )}
            {pinned.length > 0 && (
              <button type="button" onClick={() => setDialog({ kind: 'pinned' })} aria-label={`${pinned.length} pinned`} className="min-h-11 min-w-11 px-2 flex items-center justify-center gap-1 text-xs font-medium tabular-nums text-amber-500 hover:text-amber-300">
                <PinIcon />{pinned.length}
              </button>
            )}
            <span
              role="status"
              aria-label={chat.connected ? 'Connected' : 'Connecting'}
              title={chat.connected ? 'Live' : 'Connecting…'}
              className={`mx-1 w-2 h-2 rounded-full ${chat.connected ? 'bg-emerald-400' : 'bg-gray-600'}`}
            />
            <span className="lg:hidden"><NotificationBell /></span>
            <span className="hidden lg:block"><PageToolbar backTo={`/groups/${groupId}`} onReload={() => void history.refetch()} /></span>
          </div>
        </header>

        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
            if (atBottom.current) setShowNewPill(false)
          }}
          className="absolute inset-x-0 overflow-y-auto overscroll-contain [overflow-anchor:none]"
          style={{ top: headerHeight, bottom: composerHeight }}
        >
          <div ref={content} className="px-3 lg:px-4 pt-3 pb-4 space-y-1">
            {history.hasNextPage && (
              <div className="flex justify-center">
                <button type="button" onClick={loadOlder} disabled={history.isFetchingNextPage} className="min-h-11 px-4 text-sm text-indigo-400 hover:text-indigo-300 disabled:opacity-50">
                  {history.isFetchingNextPage ? 'Loading…' : 'Load older messages'}
                </button>
              </div>
            )}
            {history.isLoading ? (
              <div className="flex justify-center py-8"><Spinner className="text-indigo-400" /></div>
            ) : history.isError && messages.length === 0 ? (
              <div className="py-12 text-center text-sm text-gray-400">
                <p>{getApiErrorMessage(history.error, "Couldn't load messages.")}</p>
                <button type="button" onClick={() => void history.refetch()} className="min-h-11 text-indigo-400">Try again</button>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center py-12 text-gray-500 text-sm gap-2">
                <span className="text-3xl">#</span>
                <p>This is the beginning of <strong className="text-gray-300">#{channelName}</strong>.</p>
              </div>
            ) : (
              messages.map((message, i) => {
                const previous = messages[i - 1]
                return (
                  <MessageRow
                    key={message.clientId ?? message.id}
                    message={message}
                    grouped={previous?.userId === message.userId
                      && new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime() < GROUP_WITHIN_MS}
                    own={message.userId === userId}
                    username={usernames.get(message.userId)}
                    currentUserId={userId}
                    canPin={isAdmin}
                    editing={editingId === message.id}
                    members={members}
                    groupTags={groupTags}
                    actions={actions}
                  />
                )
              })
            )}
            {showHint && messages.length > 0 && (
              <p className="pt-3 text-center text-xs text-gray-500">Hold a message for more options. Swipe it right to reply.</p>
            )}
            <p aria-live="polite" className="min-h-4 text-xs text-gray-500 italic">
              {typingNames.length > 0 && `${typingNames.join(', ')} ${typingNames.length === 1 ? 'is' : 'are'} typing…`}
            </p>
          </div>
        </div>

        {showNewPill && (
          <button
            type="button"
            onClick={() => { atBottom.current = true; setShowNewPill(false); pin() }}
            className="absolute left-1/2 -translate-x-1/2 min-h-9 bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-4 rounded-full shadow-lg flex items-center gap-1 z-10"
            style={{ bottom: composerHeight + 12 }}
          >
            <ChevronDownIcon className="w-3.5 h-3.5" /> New messages
          </button>
        )}

        <Composer
          ref={composerRef}
          inputRef={inputRef}
          channelId={channelId}
          channelName={channelName}
          connected={chat.connected}
          connectionFailed={chat.connectionFailed}
          keyboardVisible={keyboardVisible}
          members={members}
          groupTags={groupTags}
          replyingTo={replyingTo}
          onCancelReply={() => setReplyingTo(null)}
          onReconnect={chat.reconnect}
          onSend={send}
          onTyping={chat.sendTyping}
          onStopTyping={chat.stopTyping}
        />
      </div>

      {dialog?.kind === 'create' && <CreateChannelDialog groupId={groupId} onClose={closeDialog} />}
      {settingsChannel && (
        <ChannelSettings
          groupId={groupId}
          channel={settingsChannel}
          members={members}
          groupTags={groupTags}
          onClose={closeDialog}
          onDeleted={() => { if (settingsChannel.id === channelId) navigate(`/groups/${groupId}`, { replace: true }) }}
        />
      )}
      {dialog?.kind === 'members' && channel && (
        <ChannelMembers groupId={groupId} channel={channel} members={members} canManage={isAdmin} onClose={closeDialog} />
      )}
      {dialog?.kind === 'pinned' && (
        <PinnedMessages
          messages={pinned}
          currentUserId={userId}
          members={members}
          groupTags={groupTags}
          canPin={isAdmin}
          onUnpin={actions.pin}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'menu' && dialogMessage && (
        <MessageMenu
          message={dialogMessage}
          own={dialogMessage.userId === userId}
          canPin={isAdmin}
          currentUserId={userId}
          actions={actions}
          onCopy={copy}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'delete' && dialogMessage && (
        <ConfirmDialog
          title="Delete message?"
          body="This cannot be undone."
          confirmLabel="Delete"
          onClose={closeDialog}
          onConfirm={() => { deleteMessage(dialogMessage.id); closeDialog() }}
        />
      )}
    </div>
  )
}

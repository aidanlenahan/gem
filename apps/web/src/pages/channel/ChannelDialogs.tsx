import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import Avatar from '../../components/Avatar'
import Dialog, { ConfirmDialog, DialogButton } from '../../components/Dialog'
import { PeopleIcon, PinIcon, TagIcon, TrashIcon, XIcon } from '../../components/icons'
import Spinner from '../../components/Spinner'
import {
  useAddChannelSubscriber, useChannelSubscribers, useCreateChannel, useDeleteChannel, useRemoveChannelSubscriber,
  useRenameChannel, useUpdateChannelTags, type ChannelSummary,
} from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'
import type { ChatEntry } from '../../lib/chatMessages'
import { formatTime } from './formatTime'
import MessageContent, { type ChatMember, type ChatTag } from './MessageContent'

const slug = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')

function NameField({ value, onChange, autoFocus }: { value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  return (
    <label className="block">
      <span className="block text-sm text-gray-400 mb-1">Channel name</span>
      <span className="flex items-center bg-gray-800 border border-gray-700 rounded-xl px-3 focus-within:ring-2 focus-within:ring-indigo-500">
        <span className="text-gray-500 mr-1">#</span>
        <input
          value={value}
          onChange={(e) => onChange(e.target.value.toLowerCase().replace(/\s/g, '-'))}
          placeholder="announcements"
          maxLength={32}
          autoCapitalize="none"
          autoCorrect="off"
          autoFocus={autoFocus}
          className="flex-1 min-w-0 min-h-11 bg-transparent text-white placeholder-gray-500 focus:outline-none text-sm"
        />
      </span>
    </label>
  )
}

function DialogTitle({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-bold text-white truncate">{children}</h2>
      <button type="button" aria-label="Close" onClick={onClose} className="h-11 w-11 -mr-3 shrink-0 flex items-center justify-center text-gray-500 hover:text-white">
        <XIcon className="w-5 h-5" />
      </button>
    </div>
  )
}

export function CreateChannelDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const toast = useToast()
  const create = useCreateChannel(groupId)
  const [name, setName] = useState('')
  const [isInviteOnly, setInviteOnly] = useState(false)
  return (
    <Dialog label="Create channel" onClose={onClose}>
      <h2 className="text-lg font-bold text-white">Create channel</h2>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!slug(name)) return
          try {
            await create.mutateAsync({ name: slug(name), isInviteOnly })
            toast.success(`#${slug(name)} created`)
            onClose()
          } catch {
            // the hook shows the error
          }
        }}
      >
        <NameField value={name} onChange={setName} autoFocus />
        <label className="flex items-center gap-3 min-h-11 cursor-pointer text-sm text-gray-300">
          <input type="checkbox" checked={isInviteOnly} onChange={(e) => setInviteOnly(e.target.checked)} className="w-5 h-5 rounded accent-indigo-500" />
          Invite-only channel
        </label>
        <div className="flex justify-end gap-2">
          <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
          <DialogButton type="submit" disabled={!slug(name) || create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</DialogButton>
        </div>
      </form>
    </Dialog>
  )
}

/** Rename, tags, members and delete for one channel. */
export function ChannelSettings({ groupId, channel, members, groupTags, onDeleted, onClose }: {
  groupId: string
  channel: ChannelSummary
  members: ChatMember[]
  groupTags: ChatTag[]
  onDeleted: () => void
  onClose: () => void
}) {
  const toast = useToast()
  const rename = useRenameChannel(groupId)
  const remove = useDeleteChannel(groupId)
  const [name, setName] = useState(channel.name)
  const [view, setView] = useState<'menu' | 'tags' | 'members' | 'delete'>('menu')
  const back = () => setView('menu')

  if (view === 'tags') return <ChannelTags groupId={groupId} channel={channel} groupTags={groupTags} onClose={back} />
  if (view === 'members') return <ChannelMembers groupId={groupId} channel={channel} members={members} canManage onClose={back} />
  if (view === 'delete') {
    return (
      <ConfirmDialog
        title={`Delete #${channel.name}?`}
        body="All messages in this channel will be permanently deleted. This cannot be undone."
        confirmLabel={remove.isPending ? 'Deleting…' : 'Delete'}
        busy={remove.isPending}
        onClose={back}
        onConfirm={async () => {
          try {
            await remove.mutateAsync(channel.id)
            toast.success('Channel deleted')
            onClose()
            onDeleted()
          } catch {
            // the hook shows the error
            back()
          }
        }}
      />
    )
  }

  const row = 'flex items-center gap-3 w-full min-h-12 px-4 rounded-xl bg-gray-800 hover:bg-gray-700 text-sm transition-colors text-left'
  return (
    <Dialog label={`Settings for #${channel.name}`} onClose={onClose}>
      <DialogTitle onClose={onClose}>#{channel.name}</DialogTitle>
      {!channel.isGeneral && (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault()
            try {
              await rename.mutateAsync({ channelId: channel.id, name: slug(name) })
              toast.success(`Renamed to #${slug(name)}`)
              onClose()
            } catch {
            // the hook shows the error
            }
          }}
        >
          <NameField value={name} onChange={setName} />
          <DialogButton type="submit" className="w-full" disabled={rename.isPending || !slug(name) || slug(name) === channel.name}>Rename</DialogButton>
        </form>
      )}
      <div className="space-y-2">
        <button type="button" onClick={() => setView('tags')} className={`${row} text-gray-200`}><TagIcon className="w-4 h-4 text-gray-400" />Notification tags</button>
        {channel.isInviteOnly && (
          <button type="button" onClick={() => setView('members')} className={`${row} text-gray-200`}><PeopleIcon className="w-4 h-4 text-gray-400" />Manage members</button>
        )}
        {!channel.isGeneral && (
          <button type="button" onClick={() => setView('delete')} className={`${row} text-red-400`}><TrashIcon />Delete channel</button>
        )}
      </div>
    </Dialog>
  )
}

function ChannelTags({ groupId, channel, groupTags, onClose }: { groupId: string; channel: ChannelSummary; groupTags: ChatTag[]; onClose: () => void }) {
  const toast = useToast()
  const update = useUpdateChannelTags(groupId)
  const [selected, setSelected] = useState<string[]>(() => channel.tags?.map((t) => t.id) ?? [])
  return (
    <Dialog label="Channel tags" onClose={onClose}>
      <h2 className="text-lg font-bold text-white">Channel tags</h2>
      <p className="text-sm text-gray-400">People subscribed to these tags are notified of messages in this channel. Leave them all off to notify everyone.</p>
      {groupTags.length === 0 ? (
        <p className="text-sm text-gray-500">
          No tags in this group yet.{' '}
          <Link to={`/groups/${groupId}/manage#tags`} className="text-indigo-400 underline">Create one</Link>
        </p>
      ) : (
        <div>
          {groupTags.map((tag) => (
            <label key={tag.id} className="flex items-center gap-3 min-h-11 cursor-pointer">
              <input
                type="checkbox"
                checked={selected.includes(tag.id)}
                onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, tag.id] : prev.filter((id) => id !== tag.id)))}
                className="w-5 h-5 rounded accent-indigo-500"
              />
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color ?? '#6366f1' }} />
              <span className="text-sm text-gray-200">{tag.name}</span>
            </label>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
        <DialogButton
          disabled={update.isPending}
          onClick={async () => {
            try {
              await update.mutateAsync({ channelId: channel.id, tagIds: selected })
              toast.success('Channel tags updated')
              onClose()
            } catch {
            // the hook shows the error
            }
          }}
        >
          {update.isPending ? 'Saving…' : 'Save'}
        </DialogButton>
      </div>
    </Dialog>
  )
}

/** Admins see the whole group so they can add people; everyone else sees who is in. */
export function ChannelMembers({ groupId, channel, members, canManage, onClose }: {
  groupId: string
  channel: ChannelSummary
  members: ChatMember[]
  canManage: boolean
  onClose: () => void
}) {
  const toast = useToast()
  const { data, isLoading } = useChannelSubscribers(groupId, channel.id)
  const add = useAddChannelSubscriber(groupId, channel.id)
  const remove = useRemoveChannelSubscriber(groupId, channel.id)
  const inChannel = new Set(data?.subscribers.map((s) => s.id))
  const shown = members.filter((m) => m.status === 'active' && (canManage || inChannel.has(m.userId)))

  return (
    <Dialog label={`Members of #${channel.name}`} onClose={onClose}>
      <DialogTitle onClose={onClose}>#{channel.name} members</DialogTitle>
      {isLoading ? (
        <div className="flex justify-center py-4"><Spinner className="text-indigo-400" /></div>
      ) : (
        <ul>
          {shown.map((member) => {
            const joined = inChannel.has(member.userId)
            return (
              <li key={member.userId} className="flex items-center gap-3 min-h-12">
                <Avatar name={member.name} avatarUrl={member.avatarUrl} size="sm" />
                <span className="flex-1 min-w-0 text-sm text-white truncate">{member.name}</span>
                {canManage && (
                  <DialogButton
                    tone={joined ? 'quiet' : 'primary'}
                    disabled={add.isPending || remove.isPending}
                    onClick={async () => {
                      try {
                        await (joined ? remove : add).mutateAsync(member.userId)
                      } catch (err) {
                        toast.error(getApiErrorMessage(err, `Failed to ${joined ? 'remove' : 'add'} ${member.name}`))
                      }
                    }}
                  >
                    {joined ? 'Remove' : 'Add'}
                  </DialogButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Dialog>
  )
}

export function PinnedMessages({ messages, currentUserId, members, groupTags, canPin, onUnpin, onClose }: {
  messages: ChatEntry[]
  currentUserId: string
  members: ChatMember[]
  groupTags: ChatTag[]
  canPin: boolean
  onUnpin: (message: ChatEntry) => void
  onClose: () => void
}) {
  return (
    <Dialog size="lg" label="Pinned messages" onClose={onClose}>
      <DialogTitle onClose={onClose}>
        <PinIcon className="inline w-4 h-4 mr-2 text-amber-500" />Pinned messages
      </DialogTitle>
      <ul className="divide-y divide-gray-800">
        {messages.map((msg) => (
          <li key={msg.id} className="py-3 flex items-start gap-3">
            <Avatar name={msg.user?.name ?? 'Unknown'} avatarUrl={msg.user?.avatarUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">
                {msg.user?.name ?? 'Unknown'} <span className="ml-1 font-normal text-xs text-gray-500">{formatTime(msg.createdAt)}</span>
              </p>
              <MessageContent content={msg.content} currentUserId={currentUserId} members={members} groupTags={groupTags} className="text-sm text-gray-200 break-words whitespace-pre-wrap [&_a]:text-indigo-400" />
            </div>
            {canPin && <DialogButton tone="quiet" onClick={() => onUnpin(msg)}>Unpin</DialogButton>}
          </li>
        ))}
      </ul>
    </Dialog>
  )
}

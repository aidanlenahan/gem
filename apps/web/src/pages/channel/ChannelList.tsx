import { Link } from 'react-router-dom'
import { ChevronLeftIcon, DotsIcon, LockIcon, PlusIcon } from '../../components/icons'
import type { ChannelSummary } from '../../hooks/useGroups'

/** The channels of a group, used by both the desktop sidebar and the phone drawer. */
export default function ChannelList({ channels, groupId, channelId, canManage, onCreate, onManage, onNavigate, trailing }: {
  channels: ChannelSummary[]
  groupId: string
  channelId: string
  canManage: boolean
  onCreate: () => void
  onManage: (channelId: string) => void
  onNavigate?: () => void
  trailing?: React.ReactNode
}) {
  return (
    <>
      <div className="flex items-center justify-between pl-3 pr-1 pt-2">
        <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Channels</span>
        <div className="flex items-center">
          {canManage && (
            <button type="button" onClick={onCreate} title="New channel" aria-label="New channel" className="h-11 w-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-gray-800">
              <PlusIcon className="w-5 h-5" />
            </button>
          )}
          {trailing}
        </div>
      </div>
      <nav aria-label="Channels" className="space-y-0.5 px-1">
        {channels.map((ch) => {
          const current = ch.id === channelId
          const unread = current ? 0 : ch.unreadCount ?? 0
          return (
            <div key={ch.id} className={`group/ch flex items-center rounded-lg transition-colors ${current ? 'bg-indigo-900' : 'hover:bg-gray-800'}`}>
              <Link
                to={`/groups/${groupId}/channels/${ch.id}`}
                onClick={onNavigate}
                aria-current={current ? 'page' : undefined}
                className={`flex-1 min-w-0 min-h-11 lg:min-h-9 px-3 text-sm flex items-center gap-1.5 ${current || unread > 0 ? 'text-white font-medium' : 'text-gray-400 hover:text-gray-200'}`}
              >
                {ch.isInviteOnly ? <LockIcon className="w-3.5 h-3.5 text-gray-500 shrink-0" /> : <span className="text-gray-500">#</span>}
                <span className="truncate">{ch.name}</span>
                {ch.tags?.map((t) => (
                  <span key={t.id} title={t.name} className="shrink-0 w-2 h-2 rounded-full" style={{ backgroundColor: t.color ?? '#6366f1' }} />
                ))}
                {unread > 0 && (
                  <span className="ml-auto shrink-0 bg-indigo-600 text-white text-[11px] font-bold px-1.5 py-0.5 rounded-full leading-none">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </Link>
              {canManage && (
                <button
                  type="button"
                  onClick={() => onManage(ch.id)}
                  aria-label={`Settings for #${ch.name}`}
                  title="Channel settings"
                  className="shrink-0 h-11 w-11 lg:h-9 lg:w-9 flex items-center justify-center text-gray-500 hover:text-white lg:opacity-0 lg:group-hover/ch:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  <DotsIcon className="w-5 h-5" />
                </button>
              )}
            </div>
          )
        })}
      </nav>
      <Link to={`/groups/${groupId}`} onClick={onNavigate} className="mt-auto min-h-11 px-3 flex items-center gap-1 text-sm text-gray-500 hover:text-gray-300 transition-colors">
        <ChevronLeftIcon /> Back to group
      </Link>
    </>
  )
}

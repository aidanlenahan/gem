import { useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '../../components/EmptyState'
import Spinner from '../../components/Spinner'
import { useGroupChannels, useSubscribeGroupChannel, useUnsubscribeGroupChannel } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'
import { CreateChannelDialog } from '../channel/ChannelDialogs'

export default function ChannelsTab({ groupId, isAdmin }: { groupId: string; isAdmin: boolean }) {
  const toast = useToast()
  const { data: channelsData, isLoading } = useGroupChannels(groupId)
  const subscribeChannel = useSubscribeGroupChannel(groupId)
  const unsubscribeChannel = useUnsubscribeGroupChannel(groupId)
  const [creating, setCreating] = useState(false)

  const sortedChannels = [...(channelsData?.channels ?? [])].sort(
    (a, b) => (b.isGeneral ? 1 : 0) - (a.isGeneral ? 1 : 0)
  )

  const handleChannelToggle = async (channelId: string, isSubscribed: boolean) => {
    try {
      if (isSubscribed) {
        await unsubscribeChannel.mutateAsync(channelId)
        toast.success('Channel unsubscribed')
      } else {
        await subscribeChannel.mutateAsync(channelId)
        toast.success('Channel subscribed')
      }
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to update channel subscription'))
    }
  }

  if (isLoading) return <div className="flex justify-center py-8"><Spinner className="text-indigo-400" /></div>

  return (
    <div className="space-y-2">
      {isAdmin && (
        <div className="flex justify-end pb-1">
          <button
            onClick={() => setCreating(true)}
            className="min-h-11 px-2 flex items-center gap-1.5 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
          >
            <span className="text-base leading-none">+</span> New channel
          </button>
        </div>
      )}
      {!sortedChannels.length ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <EmptyState title="No channels" description={isAdmin ? 'Create the first channel for your group.' : 'Channels are for group discussions. Ask an admin to create one.'} />
          {isAdmin && (
            <button
              onClick={() => setCreating(true)}
              className="mt-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-medium transition-colors"
            >
              Create channel
            </button>
          )}
        </div>
      ) : (
        sortedChannels.map((ch) => (
          <div
            key={ch.id}
            className="flex items-center justify-between gap-3 bg-gray-900 rounded-xl p-3 border border-gray-800"
          >
            <Link
              to={`/groups/${groupId}/channels/${ch.id}`}
              className="min-w-0 flex-1 group"
            >
              <p className="text-sm font-medium text-white truncate group-hover:text-indigo-300 transition-colors">
                # {ch.name}
              </p>
              <p className="text-xs text-gray-500">
                {ch.subscriberCount} subscribers · {ch.messageCount} messages
              </p>
            </Link>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span
                className={`text-xs px-2 py-1 rounded-full ${
                  ch.isInviteOnly
                    ? 'bg-amber-900 text-amber-300'
                    : 'bg-emerald-900 text-emerald-300'
                }`}
              >
                {ch.isInviteOnly ? 'Invite-only' : 'Open'}
              </span>
              {!ch.isGeneral && (
                <button
                  onClick={() => handleChannelToggle(ch.id, Boolean(ch.isSubscribed))}
                  disabled={subscribeChannel.isPending || unsubscribeChannel.isPending || Boolean(ch.isInviteOnly && !ch.isSubscribed)}
                  className={`text-sm min-h-11 px-3 rounded-full transition-colors disabled:opacity-50 ${
                    ch.isSubscribed
                      ? 'bg-indigo-900 text-indigo-300 hover:bg-indigo-800'
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                  title={ch.isInviteOnly && !ch.isSubscribed ? 'This channel requires an invite to subscribe' : undefined}
                >
                  {ch.isSubscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              )}
            </div>
          </div>
        ))
      )}

      {creating && <CreateChannelDialog groupId={groupId} onClose={() => setCreating(false)} />}
    </div>
  )
}

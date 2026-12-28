import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Avatar from '../../components/Avatar'
import Dialog from '../../components/Dialog'
import { XIcon } from '../../components/icons'
import { useGroupMembers } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'

type Invite = { id: string; userId: string; invitedUser: { id: string; name: string; avatarUrl?: string | null } }

/** Who can see a private event, and adding or removing them. */
export default function InviteDialog({ eventId, groupId, canInvite, onClose }: {
  eventId: string
  groupId: string
  canInvite: boolean
  onClose: () => void
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const currentUser = useAuthStore((s) => s.user)
  const { data: membersData } = useGroupMembers(groupId)
  const queryKey = ['events', eventId, 'invites']
  const { data } = useQuery({ queryKey, queryFn: () => apiFetch<{ invites: Invite[] }>(`/events/${eventId}/invites`) })
  const invites = data?.invites ?? []
  const invitedIds = new Set(invites.map((i) => i.userId))
  const invitableMembers = (membersData?.members ?? []).filter(
    (m) => m.status === 'active' && m.userId !== currentUser?.id && !invitedIds.has(m.userId),
  )

  const change = useMutation({
    mutationFn: ({ userId, invite }: { userId: string; invite: boolean }) => invite
      ? apiFetch(`/events/${eventId}/invites`, { method: 'POST', body: JSON.stringify({ userId }) })
      : apiFetch(`/events/${eventId}/invites/${userId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey }),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update invitations')),
  })

  return (
    <Dialog size="md" label="Invited members" onClose={onClose}>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white">Invited members</h2>
        <button type="button" onClick={onClose} className="h-11 w-11 -mr-3 flex items-center justify-center text-gray-400 hover:text-white" aria-label="Close">
          <XIcon className="w-5 h-5" />
        </button>
      </div>
      {/* Already invited */}
      {invites.length > 0 && (
        <div className="mb-4">
          <p className="text-xs text-gray-500 mb-2">Already invited</p>
          <div className="space-y-1">
            {invites.map((inv) => (
              <div key={inv.id} className="flex items-center justify-between gap-2">
                <span className="text-sm text-indigo-300 truncate">{inv.invitedUser.name}</span>
                {canInvite && (
                  <button
                    onClick={() => change.mutate({ userId: inv.userId, invite: false })}
                    disabled={change.isPending}
                    className="shrink-0 h-11 w-11 flex items-center justify-center text-gray-500 hover:text-red-400 transition-colors disabled:opacity-40"
                    aria-label={`Remove ${inv.invitedUser.name}`}
                  >
                    <XIcon />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Invitable members — admin / creator only */}
      {canInvite && (
        invitableMembers.length === 0 ? (
          <p className="text-sm text-gray-500">All group members have already been invited.</p>
        ) : (
          <div className="space-y-2">
            {invitableMembers.map((m) => (
              <div key={m.userId} className="flex items-center justify-between gap-3 min-h-12">
                <div className="flex items-center gap-2 min-w-0">
                  <Avatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm text-white truncate">{m.name}</p>
                    {m.username && <p className="text-xs text-indigo-400">@{m.username}</p>}
                  </div>
                </div>
                <button
                  onClick={() => change.mutate({ userId: m.userId, invite: true })}
                  disabled={change.isPending}
                  className="shrink-0 px-4 min-h-11 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
                >
                  Invite
                </button>
              </div>
            ))}
          </div>
        )
      )}
    </Dialog>
  )
}

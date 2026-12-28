import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Avatar from '../../components/Avatar'
import Dialog, { ConfirmDialog } from '../../components/Dialog'
import { DotsIcon, LeaveIcon } from '../../components/icons'
import {
  useApproveMember, useDenyMember, useGroupInviteCode, useGroupMembers, useLeaveGroup, useRegenerateInviteCode,
  useMuteMember, useRemoveMember, useUnmuteMember, useUpdateMemberRole,
} from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { useAuthStore } from '../../stores/authStore'

type Member = NonNullable<ReturnType<typeof useGroupMembers>['data']>['members'][number]

/** An admin has stopped this person from posting. Muting someone's notifications is a different, personal thing. */
const isSilenced = (m: Member) => !!m.mutedUntil && new Date(m.mutedUntil) > new Date()

const MENU_ITEM = 'w-full min-h-12 px-5 text-left text-base text-gray-200 hover:bg-gray-800'

function RoleGlyph({ role }: { role: 'owner' | 'admin' | 'member' }) {
  if (role === 'owner') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" className="h-[1.35rem] w-[1.35rem]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 18h14l-1-9-4 3-2-5-2 5-4-3-1 9Z" />
      </svg>
    )
  }

  if (role === 'admin') {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 3 6 6v5c0 4.5 2.4 7.7 6 10 3.6-2.3 6-5.5 6-10V6l-6-3Z" />
      </svg>
    )
  }

  return null
}

export default function MembersTab({ groupId, isOwner, isAdmin }: { groupId: string; isOwner: boolean; isAdmin: boolean }) {
  const navigate = useNavigate()
  const toast = useToast()
  const currentUser = useAuthStore((s) => s.user)
  const { data: membersData } = useGroupMembers(groupId)
  const pendingMembers = membersData?.members.filter((m) => m.status === 'pending') ?? []
  const activeMembers = membersData?.members.filter((m) => m.status === 'active') ?? []

  const [showInviteCode, setShowInviteCode] = useState(false)
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)
  const [menuFor, setMenuFor] = useState<Member | null>(null)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const { data: inviteCodeData, refetch: refetchInviteCode } = useGroupInviteCode(groupId, showInviteCode)
  const updateMemberRole = useUpdateMemberRole(groupId)
  const removeMember = useRemoveMember(groupId)
  const regenerateCode = useRegenerateInviteCode(groupId)
  const approveMember = useApproveMember(groupId)
  const denyMember = useDenyMember(groupId)
  const leaveGroup = useLeaveGroup(groupId)
  const muteMember = useMuteMember(groupId)
  const unmuteMember = useUnmuteMember(groupId)

  const qc = useQueryClient()
  const { data: mutedData } = useQuery({
    queryKey: ['users', 'muted'],
    queryFn: () => apiFetch<{ mutedUsers: { id: string }[] }>('/users/muted'),
  })
  const mutedSet = new Set(mutedData?.mutedUsers.map((u) => u.id))
  const toggleMute = useMutation({
    mutationFn: (userId: string) =>
      apiFetch(`/users/${userId}/mute`, { method: mutedSet.has(userId) ? 'DELETE' : 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users', 'muted'] }),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to change notifications for this person')),
  })

  const copy = async (text: string | undefined, what: 'link' | 'code') => {
    if (!text) return
    if (!(await copyText(text))) return toast.error(`Couldn't copy the ${what}`)
    setCopied(what)
    setTimeout(() => setCopied(null), 2000)
  }

  const handleRoleToggle = async (userId: string, currentRole: string) => {
    const newRole = currentRole === 'admin' ? 'member' : 'admin'
    try {
      await updateMemberRole.mutateAsync({ userId, role: newRole })
      toast.success(`Member ${newRole === 'admin' ? 'promoted to admin' : 'demoted to member'}`)
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to update role'))
    }
  }

  const handleRemoveMember = async (userId: string) => {
    try {
      await removeMember.mutateAsync(userId)
      setRemoving(null)
      toast.success('Member removed')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to remove member'))
    }
  }

  const handleRegenerateCode = async () => {
    try {
      await regenerateCode.mutateAsync()
      await refetchInviteCode()
      toast.success('Invite code regenerated')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to regenerate code'))
    }
  }

  const handleApprove = async (userId: string) => {
    try {
      await approveMember.mutateAsync(userId)
      toast.success('Member approved')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to approve member'))
    }
  }

  const handleDeny = async (userId: string) => {
    try {
      await denyMember.mutateAsync(userId)
      toast.success('Request denied')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to deny request'))
    }
  }

  const handleLeaveGroup = async () => {
    try {
      await leaveGroup.mutateAsync()
      navigate('/groups')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to leave group'))
    }
  }

  return (
    <div className="space-y-4">
      {/* Invite Users button + invite code panel — all members */}
      <div className="flex justify-end">
        <button
          onClick={() => setShowInviteCode(true)}
          className="text-sm min-h-11 px-4 rounded-lg bg-indigo-900/50 border border-indigo-700 text-indigo-300 hover:bg-indigo-800/50 transition-colors font-medium"
        >
          Invite Users
        </button>
      </div>

      {/* Invite code panel — all members can view/copy; only admins can regen */}
      {showInviteCode && (
        <div className="bg-gray-900 rounded-xl border border-indigo-800 p-4 space-y-3">
          <p className="text-sm text-gray-400">Send this link or code to people you'd like in the group. An admin approves each request.</p>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={inviteCodeData?.inviteUrl ?? ''}
              placeholder="Invite link will appear here"
              className="flex-1 min-w-0 text-xs bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-gray-300 font-mono"
            />
            <button
              onClick={() => void copy(inviteCodeData?.inviteUrl, 'link')}
              disabled={!inviteCodeData?.inviteUrl}
              className="px-3 min-h-11 rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 transition-colors text-sm disabled:opacity-50"
            >
              {copied === 'link' ? 'Copied!' : 'Copy link'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 font-mono text-lg tracking-widest text-indigo-300 bg-gray-800 rounded-lg px-4 py-2 select-all">
              {inviteCodeData?.inviteCode
                ? inviteCodeData.inviteCode.match(/.{1,4}/g)?.join('-')
                : '————————————'}
            </code>
            <button
              onClick={() => void copy(inviteCodeData?.inviteCode, 'code')}
              disabled={!inviteCodeData?.inviteCode}
              className="px-3 min-h-11 rounded-lg bg-gray-800 text-gray-300 hover:bg-gray-700 transition-colors text-sm disabled:opacity-50"
            >
              {copied === 'code' ? 'Copied!' : 'Copy code'}
            </button>
          </div>
          <div className="flex items-center justify-between">
            {isAdmin && (
              <button
                onClick={handleRegenerateCode}
                disabled={regenerateCode.isPending}
                className="min-h-11 text-sm text-gray-500 hover:text-red-400 transition-colors disabled:opacity-50"
              >
                {regenerateCode.isPending ? 'Regenerating...' : 'Regenerate code (invalidates current)'}
              </button>
            )}
            <button
              onClick={() => setShowInviteCode(false)}
              className="min-h-11 text-sm text-gray-500 hover:text-gray-300 transition-colors ml-auto"
            >
              Hide
            </button>
          </div>
        </div>
      )}

      {/* Pending join requests — owner/admin only */}
      {isAdmin && pendingMembers.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-amber-400 uppercase tracking-wider mb-2">
            Pending Requests ({pendingMembers.length})
          </h4>
          <div className="space-y-2">
            {pendingMembers.map((m) => (
              <div
                key={m.userId}
                className="flex items-center gap-3 bg-amber-900/20 rounded-xl p-3 border border-amber-800/50"
              >
                <Avatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{m.name}</p>
                  {m.username && (
                    <p className="text-xs text-indigo-400">@{m.username}</p>
                  )}
                  {m.email && <p className="text-xs text-gray-500">{m.email}</p>}
                </div>
                <span className="text-xs px-2 py-1 rounded-full bg-amber-900 text-amber-300">
                  pending
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleApprove(m.userId)}
                    disabled={approveMember.isPending}
                    className="text-sm min-h-11 px-3 rounded-lg bg-emerald-900 text-emerald-300 hover:bg-emerald-800 transition-colors disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => handleDeny(m.userId)}
                    disabled={denyMember.isPending}
                    className="text-sm min-h-11 px-3 rounded-lg bg-red-900 text-red-300 hover:bg-red-800 transition-colors disabled:opacity-50"
                  >
                    Deny
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active members */}
      {activeMembers.length > 0 && (
        <div className="space-y-2">
          {pendingMembers.length > 0 && isAdmin && (
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
              Active Members ({activeMembers.length})
            </h4>
          )}
          {activeMembers.map((m) => {
            const isSelf = m.userId === currentUser?.id
            return (
            <div
              key={m.userId}
              className="flex items-center gap-3 bg-gray-900 rounded-xl p-3 border border-gray-800"
            >
              <Avatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
              <div className="flex-1 min-w-0">
                {isSelf ? (
                  <Link
                    to="/profile"
                    className="text-sm font-medium text-white hover:text-indigo-300 transition-colors truncate block"
                  >
                    {m.name}<span className="text-xs text-gray-500 ml-1">(you)</span>
                  </Link>
                ) : m.username ? (
                  <Link
                    to={`/u/${m.username}`}
                    className="text-sm font-medium text-white hover:text-indigo-300 transition-colors truncate block"
                  >
                    {m.name}
                  </Link>
                ) : (
                  <p className="text-sm font-medium text-white truncate">{m.name}</p>
                )}
                {m.username && (
                  <p className="text-xs text-indigo-400">@{m.username}</p>
                )}
                {m.email && <p className="text-xs text-gray-500">{m.email}</p>}
              </div>
              {(m.role === 'owner' || m.role === 'admin') && (
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-amber-300"
                  title={m.role === 'owner' ? 'Owner' : 'Admin'}
                  aria-label={m.role === 'owner' ? 'Owner' : 'Admin'}
                >
                  <RoleGlyph role={m.role} />
                </span>
              )}
              {isSelf && !isOwner && (
                <button
                  type="button"
                  aria-label="Leave group"
                  title="Leave group"
                  onClick={() => setConfirmLeave(true)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-red-500 hover:text-red-400 hover:bg-red-950/40 transition-colors"
                >
                  <LeaveIcon className="h-5 w-5" />
                </button>
              )}
              {!isSelf && (
                <button
                  type="button"
                  aria-label={`Actions for ${m.name}`}
                  onClick={() => setMenuFor(m)}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-gray-300 transition-colors hover:bg-gray-800"
                >
                  <DotsIcon className="h-5 w-5" />
                </button>
              )}
            </div>
          )})}
        </div>
      )}

      {menuFor && (
        <Dialog variant="sheet" label={`Actions for ${menuFor.name}`} onClose={() => setMenuFor(null)}>
          <p className="px-5 pt-5 pb-3 font-semibold text-white truncate">{menuFor.name}</p>
          <div className="pb-2">
            <button type="button" className={MENU_ITEM} onClick={() => { toggleMute.mutate(menuFor.userId); setMenuFor(null) }}>
              {mutedSet.has(menuFor.userId) ? 'Unmute notifications' : 'Mute notifications'}
            </button>
            {isAdmin && menuFor.role !== 'owner' && (
              <>
                {isOwner && (
                  <button type="button" className={MENU_ITEM} onClick={() => { void handleRoleToggle(menuFor.userId, menuFor.role); setMenuFor(null) }}>
                    {menuFor.role === 'admin' ? 'Demote to member' : 'Promote to admin'}
                  </button>
                )}
                <button
                  type="button"
                  className={MENU_ITEM}
                  onClick={() => {
                    if (isSilenced(menuFor)) unmuteMember.mutate(menuFor.userId)
                    else muteMember.mutate({ userId: menuFor.userId })
                    setMenuFor(null)
                  }}
                >
                  {isSilenced(menuFor) ? 'Let them post again' : 'Stop them from posting'}
                </button>
                <button type="button" className={`${MENU_ITEM} text-red-400!`} onClick={() => { setRemoving(menuFor); setMenuFor(null) }}>
                  Remove from group
                </button>
              </>
            )}
          </div>
        </Dialog>
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          body="They lose access to the group's events, photos and chats."
          confirmLabel="Remove"
          busy={removeMember.isPending}
          onClose={() => setRemoving(null)}
          onConfirm={() => void handleRemoveMember(removing.userId)}
        />
      )}
      {confirmLeave && (
        <ConfirmDialog
          title="Leave this group?"
          body="You'd need a new invite to come back."
          confirmLabel="Leave"
          busy={leaveGroup.isPending}
          onClose={() => setConfirmLeave(false)}
          onConfirm={() => void handleLeaveGroup()}
        />
      )}
    </div>
  )
}

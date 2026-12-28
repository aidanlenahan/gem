import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Avatar from '../../components/Avatar'
import { Button, Section } from '../../components/form'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'

type MutedUser = { id: string; name: string; username?: string | null; avatarUrl?: string | null }

export default function MutedPeopleSection() {
  const toast = useToast()
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['users', 'muted'],
    queryFn: () => apiFetch<{ mutedUsers: MutedUser[] }>('/users/muted'),
  })
  const unmute = useMutation({
    mutationFn: (userId: string) => apiFetch(`/users/${userId}/mute`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users', 'muted'] }),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to unmute this person')),
  })

  return (
    <Section title="Muted people" body="You get no notifications about what they do. You can still see them, and they can see you.">
      {!data?.mutedUsers.length ? (
        <p className="text-sm text-gray-500">Nobody.</p>
      ) : (
        <ul className="space-y-2">
          {data.mutedUsers.map((person) => (
            <li key={person.id} className="flex items-center gap-3">
              <Avatar name={person.name} avatarUrl={person.avatarUrl} size="sm" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{person.name}</p>
                {person.username && <p className="text-xs text-gray-500 truncate">@{person.username}</p>}
              </div>
              <Button tone="plain" disabled={unmute.isPending} onClick={() => unmute.mutate(person.id)}>Unmute</Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

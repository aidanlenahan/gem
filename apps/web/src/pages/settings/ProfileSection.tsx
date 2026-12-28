import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import Avatar from '../../components/Avatar'
import { Button, Section, SettingRow } from '../../components/form'
import Switch from '../../components/Switch'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'

// Must match POST /users/me/avatar on the API
const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 2 * 1024 * 1024

export default function ProfileSection() {
  const { user, setUser } = useAuthStore()
  const toast = useToast()
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  if (!user) return null

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!TYPES.includes(file.type)) return toast.error('Photos must be JPEG, PNG or WebP')
    if (file.size > MAX_BYTES) return toast.error('Photos must be under 2 MB')

    setBusy(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const { avatarUrl } = await apiFetch<{ avatarUrl: string }>('/users/me/avatar', { method: 'POST', body })
      setUser({ ...user, avatarUrl })
      toast.success('Profile photo updated')
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to upload photo. Please try again.'))
    } finally {
      setBusy(false)
    }
  }

  const toggleEmail = async () => {
    setBusy(true)
    try {
      const data = await apiFetch<{ user: { showEmail: boolean } }>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ showEmail: !user.showEmail }),
      })
      setUser({ ...user, showEmail: data.user.showEmail })
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update email visibility'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Profile">
      <div className="flex items-center gap-4">
        <Avatar name={user.name} avatarUrl={user.avatarUrl} size="lg" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-white truncate">{user.name}</p>
          {user.username && <p className="text-xs text-gray-400 truncate">@{user.username}</p>}
        </div>
        <input ref={fileInput} type="file" accept={TYPES.join(',')} className="hidden" onChange={upload} />
        <Button tone="plain" disabled={busy} onClick={() => fileInput.current?.click()}>Change photo</Button>
      </div>
      <SettingRow title="Show my email" body="People in your groups can see it on your profile">
        <Switch label="Show my email" checked={!!user.showEmail} disabled={busy} onChange={() => void toggleEmail()} />
      </SettingRow>
    </Section>
  )
}

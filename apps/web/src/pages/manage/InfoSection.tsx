import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button, Section, SettingRow, TextArea, TextField } from '../../components/form'
import Switch from '../../components/Switch'
import { useUpdateGroup } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

export default function InfoSection({ group }: { group: { id: string; name: string; description?: string | null; statsEnabled?: boolean } }) {
  const toast = useToast()
  const updateGroup = useUpdateGroup(group.id)
  const [name, setName] = useState(group.name)
  const [description, setDescription] = useState(group.description ?? '')

  const save = (changes: Parameters<typeof updateGroup.mutate>[0], done: string) =>
    updateGroup.mutate(changes, {
      onSuccess: () => toast.success(done),
      onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update group')),
    })

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) save({ name: name.trim(), description: description.trim() }, 'Group info updated')
  }

  return (
    <Section title="Group info">
      <form onSubmit={submit} className="space-y-3">
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        <TextArea label="Description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="Optional" />
        <div className="flex justify-end">
          <Button type="submit" disabled={updateGroup.isPending || !name.trim()}>Save changes</Button>
        </div>
      </form>
      <div className="border-t border-gray-800 pt-3">
        <SettingRow title="Stats page" body="When on, all members can see the group's stats">
          <Switch
            label="Stats page"
            checked={!!group.statsEnabled}
            disabled={updateGroup.isPending}
            onChange={() => save({ statsEnabled: !group.statsEnabled }, group.statsEnabled ? 'Stats page turned off' : 'Stats page turned on')}
          />
        </SettingRow>
      </div>
    </Section>
  )
}

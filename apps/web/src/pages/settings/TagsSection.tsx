import { useId, useState } from 'react'
import { Section, SettingRow } from '../../components/form'
import Switch from '../../components/Switch'
import { useGroups } from '../../hooks/useGroups'
import { useTagPreferences, useUpdateTagPreference } from '../../hooks/useNotifications'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

export default function TagsSection() {
  const toast = useToast()
  const id = useId()
  const { data: groupsData } = useGroups()
  const groups = groupsData?.groups ?? []
  const [picked, setPicked] = useState('')
  const groupId = picked || groups[0]?.id || ''
  const { data } = useTagPreferences(groupId)
  const update = useUpdateTagPreference()
  if (groups.length === 0) return null

  return (
    <Section title="Topics" body="Follow a tag to hear about events that have it.">
      <div>
        <label htmlFor={id} className="block text-xs font-medium text-gray-400 mb-1">Group</label>
        <select
          id={id}
          value={groupId}
          onChange={(e) => setPicked(e.target.value)}
          className="w-full min-h-11 bg-gray-800 border border-gray-700 rounded-lg px-3 text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </div>
      {data && data.preferences.length === 0 && <p className="text-sm text-gray-500">No tags in this group yet.</p>}
      {data?.preferences.map((pref) => (
        <SettingRow key={pref.tagId} title={pref.tagName}>
          <Switch
            label={`Follow ${pref.tagName}`}
            checked={pref.subscribed}
            disabled={update.isPending}
            onChange={() => update.mutate(
              { tagId: pref.tagId, subscribed: !pref.subscribed },
              { onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update tag')) },
            )}
          />
        </SettingRow>
      ))}
    </Section>
  )
}

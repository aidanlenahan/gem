import { useState, useEffect } from 'react'
import PageToolbar from '../components/PageToolbar'
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
  useTagPreferences,
  useUpdateTagPreference,
  useUntaggedPreference,
} from '../hooks/useNotifications'
import { useGroups } from '../hooks/useGroups'
import { useToast } from '../hooks/useToast'
import { getApiErrorMessage } from '../lib/api'
import PushDeviceCard from '../components/PushDeviceCard'
import Switch from '../components/Switch'
import Spinner from '../components/Spinner'

const NOTIFICATION_TYPES = [
  { key: 'chat_message', label: 'Chat Messages' },
  { key: 'event_created', label: 'New Events' },
  { key: 'event_changed', label: 'Event Changes' },
  { key: 'invite', label: 'Invitations' },
  { key: 'rsvp_update', label: 'RSVP Updates' },
  { key: 'mention', label: '@Mentions' },
] as const

const REMINDER_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Off' },
  { value: 15, label: '15 min' },
  { value: 60, label: '1 hr' },
  { value: 1440, label: '1 day' },
]

const CHANNELS = ['push', 'email', 'in_app'] as const

const CHANNEL_LABELS: Record<string, string> = {
  push: 'Push',
  email: 'Email',
  in_app: 'In-App',
}

/** Must match defaultsToOn in the API: emails for every chat message would be too much */
const defaultsToOn = (type: string, channel: string) => !(channel === 'email' && type === 'chat_message')

export default function NotificationSettingsPage() {
  useEffect(() => {
    document.title = 'Notification Settings — GEM'
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [])

  const toast = useToast()
  const { data: prefsData, isLoading, isError, error } = useNotificationPreferences()
  const updatePrefs = useUpdateNotificationPreferences()
  const updateTagPref = useUpdateTagPreference()
  const { data: groupsData } = useGroups()
  const [selectedGroupId, setSelectedGroupId] = useState<string>('')
  const { data: tagPrefsData } = useTagPreferences(selectedGroupId)
  useUntaggedPreference(selectedGroupId)


  // Build a map of preferences for easy toggling
  const [localPrefs, setLocalPrefs] = useState<
    Record<string, Record<string, boolean>>
  >({})

  // Reminder offsets per channel: null = Off, 15/60/1440 = minutes before
  const [reminderOffsets, setReminderOffsets] = useState<Record<string, number | null>>({
    push: 15,
    email: null,
    in_app: 15,
  })

  useEffect(() => {
    if (!prefsData?.preferences) return
    const map: Record<string, Record<string, boolean>> = {}
    for (const type of NOTIFICATION_TYPES) {
      map[type.key] = {}
      for (const channel of CHANNELS) {
        const pref = prefsData.preferences.find(
          (p: { type: string; channel: string; enabled: boolean }) =>
            p.type === type.key && p.channel === channel,
        )
        map[type.key][channel] = pref ? pref.enabled : defaultsToOn(type.key, channel)
      }
    }
    setLocalPrefs(map)

    // Load saved reminder offsets
    const offsets: Record<string, number | null> = { push: 15, email: null, in_app: 15 }
    for (const channel of CHANNELS) {
      const pref = prefsData.preferences.find(
        (p: { type: string; channel: string; enabled: boolean; reminderOffsetMinutes?: number | null }) =>
          p.type === 'event_start' && p.channel === channel,
      )
      if (pref) {
        offsets[channel] = pref.enabled ? (pref.reminderOffsetMinutes ?? 15) : null
      }
    }
    setReminderOffsets(offsets)
  }, [prefsData])

  const togglePref = (type: string, channel: string) => {
    setLocalPrefs((prev) => ({
      ...prev,
      [type]: { ...prev[type], [channel]: !prev[type]?.[channel] },
    }))
  }

  const handleSave = async () => {
    const prefs: Array<{ type: string; channel: string; enabled: boolean; reminderOffsetMinutes?: number | null }> = []
    for (const type of NOTIFICATION_TYPES) {
      for (const channel of CHANNELS) {
        prefs.push({
          type: type.key,
          channel,
          enabled: localPrefs[type.key]?.[channel] ?? true,
        })
      }
    }
    // Append event_start reminder prefs
    for (const channel of CHANNELS) {
      const offset = reminderOffsets[channel] ?? null
      prefs.push({
        type: 'event_start',
        channel,
        enabled: offset !== null,
        reminderOffsetMinutes: offset,
      })
    }
    try {
      await updatePrefs.mutateAsync(prefs)
      toast.success('Notification preferences saved')
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to save preferences'))
    }
  }

  if (isError) {
    return (
      <div className="px-4 py-6 sm:p-6 max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-white mb-6">Notification Settings</h1>
        <p className="text-gray-400">{getApiErrorMessage(error, 'Failed to load notification preferences.')}</p>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="text-indigo-400" />
      </div>
    )
  }

  return (
    <div className="px-4 py-6 sm:p-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-white">Notification Settings</h1>
        <PageToolbar />
      </div>

      <PushDeviceCard />

      {/* Per-type preferences */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mb-6">
        <h3 className="text-sm font-semibold text-gray-300 mb-1">
          Notification Preferences
        </h3>
        <p className="text-xs text-gray-500 mb-4">In-App controls what appears in your notification inbox. Push goes to every device you've turned on.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-gray-500">
                <th className="text-left py-2">Type</th>
                {CHANNELS.map((ch) => (
                  <th key={ch} className="text-center py-2">
                    {CHANNEL_LABELS[ch] ?? ch}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {NOTIFICATION_TYPES.map((type) => (
                <tr key={type.key} className="border-t border-gray-800">
                  <td className="py-3 text-gray-300">{type.label}</td>
                  {CHANNELS.map((ch) => (
                    <td key={ch} className="text-center py-1">
                      <Switch
                        checked={localPrefs[type.key]?.[ch] ?? defaultsToOn(type.key, ch)}
                        label={`${type.label}: ${CHANNEL_LABELS[ch]}`}
                        onChange={() => togglePref(type.key, ch)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Event Reminders */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mb-6">
        <div className="mb-4">
          <h3 className="text-sm font-semibold text-gray-300">Event Reminders</h3>
          <p className="text-xs text-gray-500 mt-0.5">Notify you before events you&apos;ve RSVPed yes to. Choose how far ahead per channel.</p>
        </div>
        <div className="space-y-4">
          {CHANNELS.map((channel) => (
            <div key={channel}>
              <p className="text-xs font-medium text-gray-400 mb-2">{CHANNEL_LABELS[channel]}</p>
              <div className="flex flex-wrap gap-2">
                {REMINDER_OPTIONS.map((opt) => {
                  const active = reminderOffsets[channel] === opt.value
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      onClick={() => setReminderOffsets((prev) => ({ ...prev, [channel]: opt.value }))}
                      className={`px-4 min-h-11 rounded-lg text-sm font-medium border transition-colors ${
                        active
                          ? 'bg-indigo-600 border-indigo-500 text-white'
                          : 'bg-gray-800 border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <button
        onClick={handleSave}
        disabled={updatePrefs.isPending}
        className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 px-6 rounded-xl transition-colors"
      >
        {updatePrefs.isPending ? 'Saving...' : 'Save Preferences'}
      </button>

      {/* Tag Subscriptions */}
      <div className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mt-6">
        <h3 className="text-sm font-semibold text-gray-300 mb-1">Tag Subscriptions</h3>
        <p className="text-xs text-gray-500 mb-4">Subscribe to tags to receive notifications for events and messages tagged with topics you care about.</p>

        {/* Group selector */}
        {groupsData?.groups && groupsData.groups.length > 0 && (
          <div className="mb-4">
            <label className="block text-xs font-medium text-gray-400 mb-1">Select group</label>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 w-full sm:w-auto"
            >
              <option value="">— Choose a group —</option>
              {groupsData.groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>
        )}

        {selectedGroupId && (
          tagPrefsData?.preferences && tagPrefsData.preferences.length > 0 ? (
            <div className="space-y-2">
              {tagPrefsData.preferences.map((pref) => (
                <div key={pref.tagId} className="flex items-center justify-between border-b border-gray-800 last:border-0">
                  <span className="text-sm text-gray-300">{pref.tagName}</span>
                  <Switch
                    checked={pref.subscribed}
                    label={`Subscribe to ${pref.tagName}`}
                    disabled={updateTagPref.isPending}
                    onChange={async () => {
                      try {
                        await updateTagPref.mutateAsync({ tagId: pref.tagId, subscribed: !pref.subscribed })
                      } catch {
                        toast.error('Failed to update tag subscription')
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500">No tags in this group yet. Admins can create tags from the group management page.</p>
          )
        )}
      </div>
    </div>
  )
}

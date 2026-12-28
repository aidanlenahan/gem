import { useState } from 'react'
import Dialog, { DialogButton } from '../../components/Dialog'
import Spinner from '../../components/Spinner'
import { useCalendarPreferences, useGroupTags, useUpdateCalendarPreferences } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'
import { copyText } from '../../lib/clipboard'

type Mode = 'all' | 'rsvp' | 'tags'
type Preferences = NonNullable<ReturnType<typeof useCalendarPreferences>['data']>

/** The personal calendar feed for a group, and which events it holds. */
export default function CalendarDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const { data: prefs } = useCalendarPreferences(groupId)
  return (
    <Dialog size="md" label="Calendar feed" onClose={onClose}>
      <h2 className="text-lg font-bold text-white">Calendar feed</h2>
      {prefs ? <Form groupId={groupId} prefs={prefs} onClose={onClose} /> : <Spinner className="text-indigo-400" />}
    </Dialog>
  )
}

function Form({ groupId, prefs, onClose }: { groupId: string; prefs: Preferences; onClose: () => void }) {
  const toast = useToast()
  const update = useUpdateCalendarPreferences(groupId)
  const { data: tagsData } = useGroupTags(groupId)
  const groupTags = tagsData?.tags ?? []
  const [mode, setMode] = useState<Mode>((prefs.filterMode as Mode) ?? 'all')
  const [tagIds, setTagIds] = useState<string[]>(prefs.tagIds ?? [])
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    if (!prefs.feedUrl || !(await copyText(prefs.feedUrl))) return toast.error("Couldn't copy the link")
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const save = async () => {
    try {
      await update.mutateAsync({ filterMode: mode, tagIds })
      toast.success('Calendar settings saved')
      onClose()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to save calendar settings'))
    }
  }

  return (
    <>
      {/* Feed URL */}
      {prefs?.feedUrl ? (
        <div className="space-y-2">
          <p className="text-xs text-gray-400">Your personal feed URL — paste into Apple Calendar, Google Calendar, or Outlook.</p>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={prefs.feedUrl}
              className="flex-1 min-w-0 text-xs bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-gray-300 font-mono"
            />
            <button
              type="button"
              onClick={() => void copy()}
              className="shrink-0 px-3 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-medium transition-colors"
            >
              {copied ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <a
            href={prefs.feedUrl.replace(/^https?:/, 'webcal:')}
            className="inline-block text-sm text-indigo-400 hover:text-indigo-300 underline py-2"
          >
            Open in calendar app
          </a>
        </div>
      ) : (
        <p className="text-xs text-gray-500">Loading your feed URL…</p>
      )}

      <hr className="border-gray-700" />

      {/* Filter settings */}
      <div className="space-y-3">
        <p className="text-sm font-medium text-gray-200">Which events appear in your feed?</p>
        {(['all', 'rsvp', 'tags'] as const).map((option) => (
          <label key={option} className="flex items-center gap-3 min-h-11 cursor-pointer">
            <input
              type="radio"
              name="calendarFilter"
              value={option}
              checked={mode === option}
              onChange={() => setMode(option)}
              className="w-5 h-5 accent-indigo-500"
            />
            <span className="text-sm text-gray-300">
              {option === 'all' && 'All events'}
              {option === 'rsvp' && 'Only events I RSVPed Yes or Maybe to'}
              {option === 'tags' && 'Only events with specific tags'}
            </span>
          </label>
        ))}

        {mode === 'tags' && (
          <div className="ml-6 space-y-2 pt-1">
            {groupTags.length === 0 ? (
              <p className="text-xs text-gray-500 italic">No tags in this group yet.</p>
            ) : groupTags.map((tag) => (
              <label key={tag.id} className="flex items-center gap-3 min-h-11 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tagIds.includes(tag.id)}
                  onChange={(e) => setTagIds((prev) =>
                    e.target.checked ? [...prev, tag.id] : prev.filter((id) => id !== tag.id)
                  )}
                  className="w-5 h-5 rounded accent-indigo-500"
                />
                {tag.color && (
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }} />
                )}
                <span className="text-sm text-gray-200">{tag.name}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
        <DialogButton onClick={() => void save()} disabled={update.isPending}>{update.isPending ? 'Saving…' : 'Save'}</DialogButton>
      </div>
    </>
  )
}

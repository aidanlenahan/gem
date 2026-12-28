import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import DateTimePicker from '../../components/DateTimePicker'
import Dialog from '../../components/Dialog'
import DurationPicker from '../../components/DurationPicker'
import { useUpdateEvent, type EventRecord } from '../../hooks/useEvents'
import { useGroupTags } from '../../hooks/useGroups'
import { usePlaceAutocomplete } from '../../hooks/usePlaceAutocomplete'
import { useToast } from '../../hooks/useToast'
import { durationInMinutes, isoToDatetimeLocal } from '../../lib/eventTime'

const MAX_EVENT_TAGS = 3

export default function EditEventDialog({ event, onClose }: { event: EventRecord; onClose: () => void }) {
  const toast = useToast()
  const updateEvent = useUpdateEvent(event.id)
  const { data: groupTagsData } = useGroupTags(event.groupId)
  const groupTags = groupTagsData?.tags ?? []

  const [title, setTitle] = useState(event.title)
  const [details, setDetails] = useState(event.details ?? '')
  const [dateTime, setDateTime] = useState(() => isoToDatetimeLocal(event.dateTime))
  const [durationMinutes, setDurationMinutes] = useState(() => durationInMinutes(event) ?? 60)
  const [tagIds, setTagIds] = useState(() => event.tags?.map((t) => t.id) ?? [])
  const [location, setLocation] = useState(event.location ?? '')
  const [maxAttendees, setMaxAttendees] = useState(event.maxAttendees != null ? String(event.maxAttendees) : '')
  const [isPrivate, setIsPrivate] = useState(event.isPrivate ?? false)
  const locationRef = useRef<HTMLInputElement>(null)
  usePlaceAutocomplete(locationRef, setLocation)

  const toggleTag = (tagId: string) => {
    if (tagIds.includes(tagId)) setTagIds(tagIds.filter((id) => id !== tagId))
    else if (tagIds.length >= MAX_EVENT_TAGS) toast.error(`You can add up to ${MAX_EVENT_TAGS} tags per event`)
    else setTagIds([...tagIds, tagId])
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const start = new Date(dateTime)
    try {
      // Empty fields are sent as null, so clearing one really clears it
      await updateEvent.mutateAsync({
        title,
        details: details || null,
        dateTime: start.toISOString(),
        endsAt: new Date(start.getTime() + durationMinutes * 60_000).toISOString(),
        location: location || null,
        maxAttendees: maxAttendees ? Number(maxAttendees) : null,
        isPrivate,
        tagIds,
      })
      toast.success('Event updated')
      onClose()
    } catch {
      // the hook shows the error
    }
  }

  return (
    <Dialog size="lg" backdropCloses={false} label="Edit event" onClose={onClose}>
      <h2 className="text-lg font-semibold text-white">Edit event</h2>
      <form onSubmit={save} className="space-y-4">
        <div>
          <label className="block text-sm text-gray-400 mb-1">Title *</label>
          <input
            aria-label="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            maxLength={100}
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-400 mb-1">Details</label>
          <textarea
            aria-label="Details"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            rows={4}
            maxLength={3000}
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm text-gray-400 mb-1">Start Date/Time *</label>
            <DateTimePicker
              value={dateTime}
              onChange={setDateTime}
              required
            />
          </div>
          <div>
            <label className="block text-sm text-gray-400 mb-1">Duration</label>
            <DurationPicker
              durationMinutes={durationMinutes}
              onChange={setDurationMinutes}
              disabled={updateEvent.isPending}
            />
          </div>
        </div>
        <div>
          <label className="block text-sm text-gray-400 mb-1">Location</label>
          <input
            aria-label="Location"
            ref={locationRef}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="e.g., Central Park"
            maxLength={200}
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-400 mb-1">Max Attendees</label>
          <input
            aria-label="Max attendees"
            type="number"
            inputMode="numeric"
            value={maxAttendees}
            onChange={(e) => setMaxAttendees(e.target.value)}
            min="1"
            placeholder="No limit"
            className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div className="flex items-center gap-3 min-h-11">
          <input
            type="checkbox"
            id="edit-private"
            checked={isPrivate}
            onChange={(e) => setIsPrivate(e.target.checked)}
            className="w-5 h-5 rounded bg-gray-800 border-gray-700 text-indigo-600 focus:ring-indigo-500"
          />
          <label htmlFor="edit-private" className="text-sm text-gray-300">
            Private event (invite-only)
          </label>
        </div>
        {groupTags.length > 0 && (
          <div>
            <label className="block text-sm text-gray-400 mb-2">Tags ({tagIds.length}/{MAX_EVENT_TAGS})</label>
            <div className="flex flex-wrap gap-2">
              {groupTags.map((tag) => {
                const selected = tagIds.includes(tag.id)
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    className={`px-4 min-h-10 rounded-full text-sm transition-colors ${
                      selected
                        ? 'bg-indigo-600 text-white'
                        : 'bg-gray-800 text-gray-400 hover:bg-gray-700'
                    }`}
                  >
                    {tag.name}
                  </button>
                )
              })}
            </div>
          </div>
        )}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-3 text-gray-400 hover:text-white text-sm transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={updateEvent.isPending}
            className="flex-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 px-4 rounded-xl transition-colors"
          >
            {updateEvent.isPending ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

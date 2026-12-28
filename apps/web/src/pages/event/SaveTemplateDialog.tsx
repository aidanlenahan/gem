import { useState } from 'react'
import type { FormEvent } from 'react'
import Dialog, { DialogButton } from '../../components/Dialog'
import type { EventRecord } from '../../hooks/useEvents'
import { useCreateEventTemplate } from '../../hooks/useEventTemplates'
import { useToast } from '../../hooks/useToast'
import { ApiError, getApiErrorMessage } from '../../lib/api'
import { durationInMinutes } from '../../lib/eventTime'

export default function SaveTemplateDialog({ event, onClose }: { event: EventRecord; onClose: () => void }) {
  const toast = useToast()
  const createTemplate = useCreateEventTemplate()
  const [name, setName] = useState(event.title)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await createTemplate.mutateAsync({
        groupId: event.groupId,
        name: name.trim(),
        title: event.title,
        details: event.details ?? undefined,
        durationMinutes: durationInMinutes(event),
        location: event.location ?? undefined,
        maxAttendees: event.maxAttendees ?? undefined,
        isPrivate: event.isPrivate ?? false,
        tagIds: event.tags?.map((t) => t.id),
      })
      toast.success('Template saved')
      onClose()
    } catch (err) {
      toast.error(err instanceof ApiError && err.code === 'TEMPLATE_LIMIT'
        ? 'This group has reached the 15-template limit. Delete a template in Manage Group to add more.'
        : getApiErrorMessage(err, 'Failed to save template'))
    }
  }

  return (
    <Dialog label="Save as template" onClose={onClose}>
      <h2 className="text-lg font-bold text-white">Save as template</h2>
      <p className="text-sm text-gray-400">Give it a name that's easy to find when you create a new event.</p>
      <form onSubmit={save} className="space-y-4">
        <input
          autoFocus
          aria-label="Template name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="Movie night"
          className="w-full min-h-11 bg-gray-800 border border-gray-700 rounded-xl px-4 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <div className="flex justify-end gap-2">
          <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
          <DialogButton type="submit" disabled={!name.trim() || createTemplate.isPending}>
            {createTemplate.isPending ? 'Saving…' : 'Save template'}
          </DialogButton>
        </div>
      </form>
    </Dialog>
  )
}

import { useState } from 'react'
import type { FormEvent } from 'react'
import Dialog, { ConfirmDialog, DialogButton } from '../../components/Dialog'
import DurationPicker from '../../components/DurationPicker'
import { Section, SettingRow, TextArea, TextField } from '../../components/form'
import { EditIcon, TrashIcon } from '../../components/icons'
import Switch from '../../components/Switch'
import { useDeleteEventTemplate, useGroupEventTemplates, useUpdateEventTemplate, type EventTemplate } from '../../hooks/useEventTemplates'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

const ICON_BUTTON = 'h-11 w-11 flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-white'

export default function TemplatesSection({ groupId }: { groupId: string }) {
  const toast = useToast()
  const { data } = useGroupEventTemplates(groupId)
  const deleteTemplate = useDeleteEventTemplate(groupId)
  const [editing, setEditing] = useState<EventTemplate | null>(null)
  const [deleting, setDeleting] = useState<EventTemplate | null>(null)
  const templates = data?.templates ?? []

  return (
    <Section title="Event templates" body={`${templates.length} of 15. To add one, choose "Save as template" on an event.`}>
      {templates.length > 0 && (
        <ul className="divide-y divide-gray-800">
          {templates.map((template) => (
            <li key={template.id} className="flex items-center gap-1 py-2">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{template.name}</p>
                <p className="text-xs text-gray-400 truncate">
                  {[template.title, template.location, template.createdBy && `by ${template.createdBy.name}`].filter(Boolean).join(' · ')}
                </p>
              </div>
              <button type="button" aria-label={`Edit ${template.name}`} onClick={() => setEditing(template)} className={ICON_BUTTON}><EditIcon /></button>
              <button type="button" aria-label={`Delete ${template.name}`} onClick={() => setDeleting(template)} className={`${ICON_BUTTON} hover:text-red-400!`}><TrashIcon /></button>
            </li>
          ))}
        </ul>
      )}
      {editing && <EditTemplateDialog template={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          body="Events made from it stay."
          confirmLabel="Delete"
          busy={deleteTemplate.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={() => deleteTemplate.mutate(deleting.id, {
            onSuccess: () => { setDeleting(null); toast.success('Template deleted') },
            onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete template')),
          })}
        />
      )}
    </Section>
  )
}

function EditTemplateDialog({ template, onClose }: { template: EventTemplate; onClose: () => void }) {
  const toast = useToast()
  const updateTemplate = useUpdateEventTemplate()
  const [name, setName] = useState(template.name)
  const [title, setTitle] = useState(template.title)
  const [details, setDetails] = useState(template.details ?? '')
  const [duration, setDuration] = useState(template.durationMinutes ?? 60)
  const [location, setLocation] = useState(template.location ?? '')
  const [maxAttendees, setMaxAttendees] = useState(template.maxAttendees != null ? String(template.maxAttendees) : '')
  const [isPrivate, setIsPrivate] = useState(template.isPrivate)

  const save = (e: FormEvent) => {
    e.preventDefault()
    updateTemplate.mutate({
      templateId: template.id,
      groupId: template.groupId,
      name: name.trim(),
      title: title.trim(),
      details: details.trim() || null,
      durationMinutes: duration || null,
      location: location.trim() || null,
      maxAttendees: maxAttendees ? Number(maxAttendees) : null,
      isPrivate,
    }, {
      onSuccess: () => { toast.success('Template updated'); onClose() },
      onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update template')),
    })
  }

  return (
    <Dialog size="lg" backdropCloses={false} label="Edit template" onClose={onClose}>
      <h2 className="text-lg font-semibold text-white">Edit template</h2>
      <form onSubmit={save} className="space-y-3">
        <TextField label="Template name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        <TextField label="Event title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} required />
        <TextArea label="Details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={3000} />
        <div>
          <p className="text-xs font-medium text-gray-400 mb-1">Duration</p>
          <DurationPicker durationMinutes={duration} onChange={setDuration} />
        </div>
        <TextField label="Max attendees" type="number" inputMode="numeric" min={1} placeholder="No limit" value={maxAttendees} onChange={(e) => setMaxAttendees(e.target.value)} />
        <TextField label="Location" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} />
        <SettingRow title="Private event" body="Only invited people see it">
          <Switch label="Private event" checked={isPrivate} onChange={() => setIsPrivate((p) => !p)} />
        </SettingRow>
        <div className="flex justify-end gap-2">
          <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
          <DialogButton type="submit" disabled={updateTemplate.isPending || !name.trim() || !title.trim()}>Save</DialogButton>
        </div>
      </form>
    </Dialog>
  )
}

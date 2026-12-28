import { useState } from 'react'
import type { FormEvent } from 'react'
import { ConfirmDialog } from '../../components/Dialog'
import { Button, Section, TextField } from '../../components/form'
import { TrashIcon } from '../../components/icons'
import { useCreateTag, useDeleteTag, useGroupTags, useUpdateTag } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

const DEFAULT_COLOR = '#6366f1'
const SWATCH = 'h-11 w-11 shrink-0 p-1 rounded-lg border border-gray-700 bg-gray-800 cursor-pointer'

export default function TagsSection({ groupId }: { groupId: string }) {
  const toast = useToast()
  const { data } = useGroupTags(groupId)
  const createTag = useCreateTag(groupId)
  const updateTag = useUpdateTag(groupId)
  const deleteTag = useDeleteTag(groupId)
  const [name, setName] = useState('')
  const [color, setColor] = useState(DEFAULT_COLOR)
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null)

  const create = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    createTag.mutate({ name: name.trim(), color }, {
      onSuccess: () => { setName(''); toast.success('Tag created') },
      onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to create tag')),
    })
  }

  return (
    <Section id="tags" title="Tags" body="Tags sort events by topic, and members can follow the ones they like.">
      {!data?.tags?.length ? (
        <p className="text-sm text-gray-500">No tags yet.</p>
      ) : (
        <ul className="divide-y divide-gray-800">
          {data.tags.map((tag) => (
            <li key={tag.id} className="flex items-center gap-3 py-1">
              <input
                type="color"
                aria-label={`Color of ${tag.name}`}
                key={tag.color}
                defaultValue={tag.color ?? DEFAULT_COLOR}
                // Saved when the picker closes, not on every step while dragging
                onBlur={(e) => {
                  if (e.target.value === (tag.color ?? DEFAULT_COLOR)) return
                  updateTag.mutate({ tagId: tag.id, color: e.target.value }, {
                    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update tag color')),
                  })
                }}
                className={SWATCH}
              />
              <span className="flex-1 min-w-0 truncate text-sm text-gray-200">{tag.name}</span>
              <button
                type="button"
                aria-label={`Delete tag ${tag.name}`}
                onClick={() => setDeleting(tag)}
                className="h-11 w-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-400 hover:bg-gray-800"
              >
                <TrashIcon />
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={create} className="flex items-end gap-2 pt-3 border-t border-gray-800">
        <div className="flex-1 min-w-0">
          <TextField label="New tag" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="Hiking" />
        </div>
        <input type="color" aria-label="Color of the new tag" value={color} onChange={(e) => setColor(e.target.value)} className={SWATCH} />
        <Button type="submit" disabled={createTag.isPending || !name.trim()}>Add</Button>
      </form>

      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          body="It's removed from every event and channel that uses it."
          confirmLabel="Delete"
          busy={deleteTag.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={() => deleteTag.mutate(deleting.id, {
            onSuccess: () => { setDeleting(null); toast.success('Tag deleted') },
            onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete tag')),
          })}
        />
      )}
    </Section>
  )
}

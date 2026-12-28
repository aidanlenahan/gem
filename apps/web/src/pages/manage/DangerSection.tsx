import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Dialog, { DialogButton } from '../../components/Dialog'
import { Button, Section, TextField } from '../../components/form'
import { useDeleteGroup } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

export default function DangerSection({ group }: { group: { id: string; name: string } }) {
  const navigate = useNavigate()
  const toast = useToast()
  const deleteGroup = useDeleteGroup(group.id)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')

  return (
    <Section tone="danger" title="Danger zone" body="Deleting the group erases all its events, channels, messages and memberships for good.">
      <Button tone="danger" onClick={() => setOpen(true)}>Delete group</Button>
      {open && (
        <Dialog label="Delete group" backdropCloses={false} onClose={() => setOpen(false)}>
          <h2 className="text-lg font-bold text-white">Delete {group.name}?</h2>
          <p className="text-sm text-gray-400">This cannot be undone.</p>
          <TextField
            label={`Type "${group.name}" to confirm`}
            autoCapitalize="off"
            autoCorrect="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <DialogButton tone="quiet" onClick={() => setOpen(false)}>Cancel</DialogButton>
            <DialogButton
              tone="danger"
              disabled={typed.trim() !== group.name.trim() || deleteGroup.isPending}
              onClick={() => deleteGroup.mutate(undefined, {
                onSuccess: () => { toast.success('Group deleted'); navigate('/groups') },
                onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete group')),
              })}
            >
              Delete for good
            </DialogButton>
          </div>
        </Dialog>
      )}
    </Section>
  )
}

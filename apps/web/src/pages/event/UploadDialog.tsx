import { useEffect, useState } from 'react'
import Dialog, { DialogButton } from '../../components/Dialog'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'

const MAX_CAPTION = 280

/** Sends the chosen photos one after another. Any that fail stay here to try again. */
export default function UploadDialog({ eventId, files, onUploaded, onClose }: {
  eventId: string
  files: File[]
  onUploaded: () => void
  onClose: () => void
}) {
  const toast = useToast()
  const [left, setLeft] = useState(files)
  const [caption, setCaption] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [previews, setPreviews] = useState<string[]>([])

  useEffect(() => {
    const urls = left.map((file) => URL.createObjectURL(file))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URLs have to be freed again
    setPreviews(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [left])

  const upload = async () => {
    const failed: File[] = []
    let error: unknown
    for (const [done, file] of left.entries()) {
      setProgress({ done, total: left.length })
      const body = new FormData()
      if (left.length === 1 && caption.trim()) body.append('caption', caption.trim())
      body.append('file', file)
      try {
        await apiFetch(`/events/${eventId}/media`, { method: 'POST', body })
        onUploaded()
      } catch (err) {
        failed.push(file)
        error = err
      }
    }
    setProgress(null)
    if (failed.length === 0) {
      toast.success(left.length === 1 ? 'Photo added' : `${left.length} photos added`)
      onClose()
    } else {
      toast.error(getApiErrorMessage(error, `${failed.length} didn't upload`))
      setLeft(failed)
    }
  }

  return (
    <Dialog label="Add photos" backdropCloses={!progress} onClose={() => { if (!progress) onClose() }}>
      <h2 className="text-lg font-semibold text-white">{left.length === 1 ? 'Add photo' : `Add ${left.length} photos`}</h2>
      <div className={left.length === 1 ? '' : 'grid grid-cols-4 gap-1 max-h-64 overflow-y-auto'}>
        {previews.map((url) => (
          <img key={url} src={url} alt="" className={`w-full object-cover rounded-lg bg-gray-800 ${left.length === 1 ? 'max-h-72' : 'aspect-square'}`} />
        ))}
      </div>
      {left.length === 1 && (
        <label className="block">
          <span className="block text-sm text-gray-400 mb-1">Caption (optional)</span>
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            maxLength={MAX_CAPTION}
            rows={2}
            className="w-full bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </label>
      )}
      <div className="flex gap-2 justify-end">
        <DialogButton tone="quiet" onClick={onClose} disabled={!!progress}>Cancel</DialogButton>
        <DialogButton onClick={() => void upload()} disabled={!!progress}>
          {progress ? `Uploading ${progress.done + 1} of ${progress.total}…` : 'Upload'}
        </DialogButton>
      </div>
    </Dialog>
  )
}

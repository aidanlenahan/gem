import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '../../components/Dialog'
import EmptyState from '../../components/EmptyState'
import { TrashIcon } from '../../components/icons'
import { MediaLightbox } from '../../components/MediaLightbox'
import { useEventMedia, useLikeMedia } from '../../hooks/useEvents'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'
import UploadDialog from './UploadDialog'

const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MB = 1024 * 1024

export default function EventMedia({ eventId, isAdmin }: { eventId: string; isAdmin: boolean }) {
  const toast = useToast()
  const qc = useQueryClient()
  const currentUser = useAuthStore((s) => s.user)
  const { data: mediaData } = useEventMedia(eventId)
  const likeMedia = useLikeMedia(eventId)
  const fileInput = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['events', eventId, 'media'] })

  const deleteMedia = useMutation({
    mutationFn: (assetId: string) => apiFetch(`/media/${assetId}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete photo')),
    onSettled: () => setDeletingId(null),
  })

  const pick = (chosen: File[]) => {
    const usable = chosen.filter((f) => TYPES.includes(f.type) && f.size <= MAX_FILE_BYTES)
    if (usable.length < chosen.length) {
      toast.error(`${chosen.length - usable.length} skipped. Photos must be JPG, PNG or WebP, up to 20 MB.`)
    }
    setFiles(usable)
  }

  return (
    <section aria-label="Photos" className="bg-gray-900 border border-gray-800 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-300">Photos</h2>
        {mediaData?.mediaUpload?.canUpload && (
          <>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="min-h-11 px-4 text-sm font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition-colors"
            >
              + Add photos
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept={TYPES.join(',')}
              className="hidden"
              onChange={(e) => {
                pick([...(e.target.files ?? [])])
                e.target.value = '' // so the same photo can be picked again
              }}
            />
          </>
        )}
      </div>

      {mediaData?.mediaUpload && !mediaData.mediaUpload.enabled && !!mediaData.media?.length && (
        <p className="text-gray-500 text-xs mb-2">Media uploads are disabled for this group.</p>
      )}

      {!mediaData?.media?.length ? (
        <EmptyState
          icon={
            <svg className="w-14 h-14" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="6" y="14" width="52" height="38" rx="5"/>
              <circle cx="20" cy="27" r="5"/>
              <polyline points="6,52 24,34 36,46 44,38 58,52"/>
            </svg>
          }
          title="No media yet"
          description={mediaData?.mediaUpload && !mediaData.mediaUpload.enabled ? 'Photo uploads are turned off for this group.' : 'Upload photos to capture this event.'}
        />
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-1.5">
          {mediaData.media.map((m, i) => {
            const canDelete = m.uploaderId === currentUser?.id || isAdmin
            return (
              <div key={m.id} className="relative group">
                <button aria-label="Open photo"
                  type="button"
                  onClick={() => setLightboxIndex(i)}
                  className="block w-full aspect-square bg-gray-800 rounded-lg overflow-hidden"
                >
                  <img src={m.thumbUrl ?? m.url} alt={m.filename} className="w-full h-full object-cover" loading="lazy" decoding="async" />
                </button>
                {/* Like button */}
                <button
                  onClick={() => likeMedia.mutate(m.id)}
                  className={`absolute bottom-1 right-1 flex items-center gap-1 min-h-9 min-w-9 justify-center px-2 rounded-full text-sm font-medium transition-colors ${
                    m.likedByMe
                      ? 'bg-red-600 text-white'
                      : 'bg-gray-900/80 text-gray-300 hover:bg-red-700 hover:text-white'
                  }`}
                  aria-label={m.likedByMe ? 'Unlike' : 'Like'}
                >
                  ♥ {m.likeCount > 0 && <span>{m.likeCount}</span>}
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => setDeletingId(m.id)}
                    className="absolute top-1 right-1 h-9 w-9 flex items-center justify-center bg-gray-950/70 text-red-300 rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    aria-label="Delete photo"
                  >
                    <TrashIcon />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {mediaData?.mediaUpload?.enabled && (
        <p className="text-xs text-gray-600 mt-2">
          {Math.round(mediaData.mediaUpload.usedBytes / MB)} MB of {Math.round(mediaData.mediaUpload.limitBytes / MB)} MB used
        </p>
      )}

      {lightboxIndex !== null && mediaData?.media && (
        <MediaLightbox
          media={mediaData.media}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          currentUserId={currentUser?.id}
          isAdmin={isAdmin}
          onSaveCaption={async (assetId, caption) => {
            await apiFetch(`/media/${assetId}/caption`, { method: 'PATCH', body: JSON.stringify({ caption }) })
            refresh()
          }}
        />
      )}
      {files.length > 0 && <UploadDialog eventId={eventId} files={files} onUploaded={refresh} onClose={() => setFiles([])} />}
      {deletingId && (
        <ConfirmDialog
          title="Delete photo?"
          body="This cannot be undone."
          confirmLabel="Delete"
          busy={deleteMedia.isPending}
          onClose={() => setDeletingId(null)}
          onConfirm={() => deleteMedia.mutate(deletingId)}
        />
      )}
    </section>
  )
}

import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import Dialog, { ConfirmDialog, DialogButton } from '../../components/Dialog'
import EmptyState from '../../components/EmptyState'
import { TrashIcon, XIcon } from '../../components/icons'
import { MediaLightbox } from '../../components/MediaLightbox'
import { PhotoGridSkeleton } from '../../components/Skeleton'
import {
  useAddToAlbum, useAlbumPhotos, useCreateAlbum, useDeleteAlbum, useDeleteGroupMediaAsset, useGroupAlbums, useGroupPhotos,
  useRemoveFromAlbum, type MediaAlbum,
} from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'

function CreateAlbumDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const toast = useToast()
  const create = useCreateAlbum(groupId)
  const [name, setName] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await create.mutateAsync({ name: name.trim() })
      toast.success('Album created')
      onClose()
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to create album'))
    }
  }
  return (
    <Dialog label="New album" onClose={onClose}>
      <h2 className="text-lg font-bold text-white">New album</h2>
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="block text-sm text-gray-400 mb-1">Album name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Summer 2026"
            maxLength={80}
            required
            autoFocus
            className="w-full min-h-11 bg-gray-800 border border-gray-700 rounded-xl px-3 text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </label>
        <div className="flex gap-2 justify-end">
          <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
          <DialogButton type="submit" disabled={create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</DialogButton>
        </div>
      </form>
    </Dialog>
  )
}

function AddToAlbumDialog({ groupId, assetId, albums, onClose }: {
  groupId: string
  assetId: string
  albums: MediaAlbum[]
  onClose: () => void
}) {
  const toast = useToast()
  const add = useAddToAlbum(groupId)
  return (
    <Dialog variant="sheet" label="Add to album" onClose={onClose}>
      <h2 className="px-5 pt-5 pb-2 text-lg font-bold text-white">Add to album</h2>
      {albums.length === 0 && <p className="px-5 pb-5 text-sm text-gray-400">No albums yet. Create one under Albums first.</p>}
      <div className="pb-2">
        {albums.map((album) => (
          <button
            key={album.id}
            type="button"
            disabled={add.isPending}
            onClick={() => add.mutate({ albumId: album.id, assetId }, {
              onSuccess: () => { toast.success(`Added to ${album.name}`); onClose() },
              onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to add the photo')),
            })}
            className="w-full min-h-12 px-5 text-left text-base text-gray-200 hover:bg-gray-800"
          >
            {album.name}
          </button>
        ))}
      </div>
    </Dialog>
  )
}

export default function MediaTab({ groupId, isAdmin }: { groupId: string; isAdmin: boolean }) {
  const qc = useQueryClient()
  const currentUser = useAuthStore((s) => s.user)
  const [view, setView] = useState<'all' | 'albums'>('all')
  const [selectedAlbum, setSelectedAlbum] = useState<MediaAlbum | null>(null)
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const [addingId, setAddingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [deletingAlbum, setDeletingAlbum] = useState<MediaAlbum | null>(null)

  const { data: photosData, isLoading: photosLoading } = useGroupPhotos(groupId)
  const { data: albumsData, isLoading: albumsLoading } = useGroupAlbums(groupId)
  const { data: albumPhotosData, isLoading: albumPhotosLoading } = useAlbumPhotos(groupId, selectedAlbum?.id ?? null)
  const deleteAlbum = useDeleteAlbum(groupId)
  const removeFromAlbum = useRemoveFromAlbum(groupId, selectedAlbum?.id ?? '')
  const deleteMedia = useDeleteGroupMediaAsset(groupId)
  const shown = (selectedAlbum ? albumPhotosData?.media : photosData?.media) ?? []

  const saveCaption = async (assetId: string, caption: string | null) => {
    await apiFetch(`/media/${assetId}/caption`, { method: 'PATCH', body: JSON.stringify({ caption }) })
    void qc.invalidateQueries({ queryKey: ['groups', groupId, 'photos'] })
    void qc.invalidateQueries({ queryKey: ['groups', groupId, 'albums'] })
  }

  return (
    <div>
      {/* Gallery link */}
      <div className="flex justify-end mb-3">
        <Link
          to={`/groups/${groupId}/gallery`}
          className="min-h-11 flex items-center gap-1.5 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          View full gallery
        </Link>
      </div>

      {/* All / Albums sub-tabs */}
      <div className="flex items-center gap-1 mb-3">
        {(['all', 'albums'] as const).map((sub) => (
          <button
            key={sub}
            type="button"
            onClick={() => { setView(sub); setSelectedAlbum(null); setOpenIndex(null) }}
            className={`px-3 min-h-11 rounded-lg text-sm font-medium transition-colors capitalize ${
              view === sub
                ? 'bg-indigo-600 text-white'
                : 'text-gray-400 hover:text-gray-200 hover:bg-gray-800'
            }`}
          >
            {sub === 'all' ? 'All Photos' : 'Albums'}
          </button>
        ))}
        {isAdmin && view === 'albums' && !selectedAlbum && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="ml-auto flex items-center gap-1 px-3 min-h-11 rounded-lg text-sm font-medium bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
          >
            + New Album
          </button>
        )}
        {selectedAlbum && (
          <button
            type="button"
            onClick={() => { setSelectedAlbum(null); setOpenIndex(null) }}
            className="ml-auto flex items-center gap-1 px-3 min-h-11 rounded-lg text-sm font-medium text-gray-400 hover:text-white transition-colors"
          >
            ← All Albums
          </button>
        )}
      </div>

      {/* All Photos grid */}
      {view === 'all' && (
        photosLoading ? (
          <PhotoGridSkeleton />
        ) : !photosData?.media?.length ? (
          <EmptyState title="No photos yet" description="Photos uploaded to events in this group will appear here." />
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 sm:gap-1.5">
            {photosData.media.map((photo, i) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => setOpenIndex(i)}
                className="group relative aspect-square overflow-hidden rounded-lg bg-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <img src={photo.thumbUrl ?? photo.url} alt={photo.filename} className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105" loading="lazy" />
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors" />
                <div className="absolute bottom-0 inset-x-0 p-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
                  <p className="text-white text-[11px] font-medium truncate leading-tight drop-shadow">{photo.event.title}</p>
                  <p className="text-white/70 text-[11px] truncate leading-tight drop-shadow">{photo.uploader?.name ?? 'Unknown'}</p>
                </div>
              </button>
            ))}
          </div>
        )
      )}

      {/* Albums grid */}
      {view === 'albums' && !selectedAlbum && (
        albumsLoading ? (
          <PhotoGridSkeleton count={6} />
        ) : !albumsData?.albums?.length ? (
          <EmptyState
            title="No albums yet"
            description={isAdmin ? 'Create an album to organise group photos.' : 'Admins can create albums to organise group photos.'}
          />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {albumsData.albums.map((album) => (
              <div key={album.id} className="group relative">
                <button
                  type="button"
                  onClick={() => setSelectedAlbum(album)}
                  className="w-full text-left"
                >
                  <div className="aspect-square bg-gray-800 rounded-xl overflow-hidden mb-2">
                    {album.coverAsset ? (
                      <img src={album.coverAsset.thumbUrl ?? album.coverAsset.url} alt={album.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" loading="lazy" decoding="async" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-600">
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-10 h-10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                      </div>
                    )}
                  </div>
                  <p className="text-sm font-medium text-gray-200 truncate">{album.name}</p>
                  <p className="text-xs text-gray-500">{album.photoCount} photo{album.photoCount !== 1 ? 's' : ''}</p>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setDeletingAlbum(album)}
                    className="absolute top-1 right-1 h-9 w-9 flex items-center justify-center bg-gray-950/70 text-red-300 rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                    aria-label={`Delete album ${album.name}`}
                  >
                    <TrashIcon />
                  </button>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {/* Album detail — photos in selected album */}
      {view === 'albums' && selectedAlbum && (
        <div>
          <div className="mb-3">
            <p className="text-base font-semibold text-gray-100">{selectedAlbum.name}</p>
            {selectedAlbum.description && <p className="text-sm text-gray-400 mt-0.5">{selectedAlbum.description}</p>}
          </div>
          {albumPhotosLoading ? (
            <PhotoGridSkeleton />
          ) : !albumPhotosData?.media?.length ? (
            <div>
              <EmptyState title="No photos in this album" description={isAdmin ? 'Open a photo under All Photos and tap + to add it.' : 'No photos have been added yet.'} />
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => { setSelectedAlbum(null); setView('all') }}
                  className="mt-3 w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors"
                >
                  Go to All Photos
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1 sm:gap-1.5">
              {albumPhotosData.media.map((photo, i) => (
                <div key={photo.id} className="group relative">
                  <button aria-label="Open photo"
                    type="button"
                    onClick={() => setOpenIndex(i)}
                    className="w-full aspect-square overflow-hidden rounded-lg bg-gray-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <img src={photo.thumbUrl ?? photo.url} alt={photo.filename} className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105" loading="lazy" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors" />
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => removeFromAlbum.mutate(photo.id)}
                      className="absolute top-1 right-1 h-8 w-8 flex items-center justify-center bg-gray-950/70 text-white rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                      aria-label="Remove from album"
                    >
                      <XIcon />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {openIndex !== null && shown.length > 0 && (
        <MediaLightbox
          media={shown}
          initialIndex={openIndex}
          onClose={() => setOpenIndex(null)}
          currentUserId={currentUser?.id}
          isAdmin={isAdmin}
          onSaveCaption={saveCaption}
          onDelete={isAdmin ? async (assetId) => { await deleteMedia.mutateAsync(assetId) } : undefined}
          onAddToAlbum={isAdmin && !selectedAlbum ? setAddingId : undefined}
        />
      )}
      {addingId && <AddToAlbumDialog groupId={groupId} assetId={addingId} albums={albumsData?.albums ?? []} onClose={() => setAddingId(null)} />}
      {creating && <CreateAlbumDialog groupId={groupId} onClose={() => setCreating(false)} />}
      {deletingAlbum && (
        <ConfirmDialog
          title={`Delete ${deletingAlbum.name}?`}
          body="The photos stay in the group; only the album goes away."
          confirmLabel="Delete"
          onClose={() => setDeletingAlbum(null)}
          onConfirm={() => { deleteAlbum.mutate(deletingAlbum.id); setDeletingAlbum(null) }}
        />
      )}
    </div>
  )
}

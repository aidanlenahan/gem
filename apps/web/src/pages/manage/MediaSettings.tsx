import { useState } from 'react'
import { ConfirmDialog } from '../../components/Dialog'
import { Button, Section, SettingRow, TextField } from '../../components/form'
import { TrashIcon } from '../../components/icons'
import Spinner from '../../components/Spinner'
import Switch from '../../components/Switch'
import { useDeleteGroupMediaAsset, useGroupMedia, useUpdateGroupMediaSettings } from '../../hooks/useGroups'
import { useToast } from '../../hooks/useToast'
import { getApiErrorMessage } from '../../lib/api'

const MB = 1024 * 1024
const formatBytes = (b: number) => (b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(1)} GB` : b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`)

export default function MediaSettings({ groupId }: { groupId: string }) {
  const toast = useToast()
  const { data, isLoading } = useGroupMedia(groupId)
  const deleteAsset = useDeleteGroupMediaAsset(groupId)
  const updateSettings = useUpdateGroupMediaSettings(groupId)
  const [unlockCode, setUnlockCode] = useState('')
  const [draftLimit, setDraftLimit] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  if (isLoading || !data) return <div className="flex justify-center py-8"><Spinner /></div>
  const { settings, media } = data
  const limitMB = draftLimit ?? Math.round(settings.storageLimitBytes / MB)
  const usedPct = Math.min(100, Math.round((settings.usedBytes / settings.storageLimitBytes) * 100))

  const save = (changes: Parameters<typeof updateSettings.mutate>[0], done: string) =>
    updateSettings.mutate(changes, {
      onSuccess: () => { toast.success(done); setUnlockCode(''); setDraftLimit(null) },
      onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to update photo settings')),
    })

  return (
    <div className="space-y-6">
      <Section title="Photo settings">
        <SettingRow title="Allow photo uploads" body="Members can add photos to this group's events">
          <Switch
            label="Allow photo uploads"
            checked={settings.enabled}
            disabled={updateSettings.isPending}
            onChange={() => save(
              { mediaUploadEnabled: !settings.enabled, ...(!settings.enabled && unlockCode ? { unlockCode } : {}) },
              settings.enabled ? 'Photo uploads turned off' : 'Photo uploads turned on',
            )}
          />
        </SettingRow>
        {settings.enabled ? (
          <SettingRow title="Everyone can upload" body="When off, only owners and admins can">
            <Switch
              label="Everyone can upload"
              checked={settings.nonAdminEnabled}
              disabled={updateSettings.isPending}
              onChange={() => save({ mediaUploadNonAdminEnabled: !settings.nonAdminEnabled }, 'Saved')}
            />
          </SettingRow>
        ) : (
          <TextField
            label="Unlock code (if you were given one)"
            autoCapitalize="characters"
            autoCorrect="off"
            value={unlockCode}
            onChange={(e) => setUnlockCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            className="font-mono"
          />
        )}

        <div>
          <label className="block">
            <span className="flex justify-between text-sm text-gray-200">
              Storage limit <span className="font-mono text-indigo-300">{limitMB} MB</span>
            </span>
            <input type="range" min={10} max={1024} step={10} value={limitMB} onChange={(e) => setDraftLimit(Number(e.target.value))} className="w-full h-11 accent-indigo-500" />
          </label>
          {draftLimit !== null && (
            <Button disabled={updateSettings.isPending} onClick={() => save({ mediaStorageLimitBytes: draftLimit * MB }, 'Storage limit saved')}>Save limit</Button>
          )}
        </div>

        <div>
          <p className="flex justify-between text-xs text-gray-500 mb-1.5">
            <span>{formatBytes(settings.usedBytes)} used</span>
            <span>of {formatBytes(settings.storageLimitBytes)}</span>
          </p>
          <div className="w-full bg-gray-800 rounded-full h-2 overflow-hidden">
            <div className={`h-2 ${usedPct > 90 ? 'bg-red-500' : usedPct > 70 ? 'bg-amber-500' : 'bg-indigo-500'}`} style={{ width: `${usedPct}%` }} />
          </div>
        </div>
      </Section>

      <Section title="All uploads">
        {media.length === 0 ? (
          <p className="text-sm text-gray-500">No photos yet.</p>
        ) : (
          <ul className="divide-y divide-gray-800">
            {media.map((asset) => (
              <li key={asset.id} className="flex items-center gap-3 py-2">
                <a href={asset.url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                  <img src={asset.thumbUrl ?? asset.url} alt={asset.filename} className="w-12 h-12 rounded-lg object-cover bg-gray-800" loading="lazy" decoding="async" />
                </a>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-200 truncate">{asset.event.title}</p>
                  <p className="text-xs text-gray-500 truncate">
                    {asset.uploader?.name ?? 'Unknown'} · {formatBytes(asset.sizeBytes)} · {new Date(asset.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${asset.filename}`}
                  onClick={() => setDeletingId(asset.id)}
                  className="h-11 w-11 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-400 hover:bg-gray-800"
                >
                  <TrashIcon />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {deletingId && (
        <ConfirmDialog
          title="Delete photo?"
          body="This cannot be undone."
          confirmLabel="Delete"
          busy={deleteAsset.isPending}
          onClose={() => setDeletingId(null)}
          onConfirm={() => deleteAsset.mutate(deletingId, {
            onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete photo')),
            onSettled: () => setDeletingId(null),
          })}
        />
      )}
    </div>
  )
}

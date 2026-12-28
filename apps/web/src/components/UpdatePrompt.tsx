import { useSyncExternalStore } from 'react'
import { applyUpdate, updateReady } from '../lib/serviceWorker'

/** Offers the new version instead of reloading under someone mid-sentence. */
export default function UpdatePrompt() {
  const ready = useSyncExternalStore(updateReady.subscribe, updateReady.get)
  if (!ready) return null
  return (
    <div role="status" className="shrink-0 pl-4 pr-2 bg-indigo-950 border-b border-indigo-800 text-indigo-100 text-sm flex items-center gap-2">
      <span className="flex-1 py-2">A new version of GEM is ready.</span>
      <button type="button" onClick={applyUpdate} className="min-h-11 px-3 font-semibold underline">Update</button>
    </div>
  )
}

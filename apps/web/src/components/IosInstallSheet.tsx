import Dialog, { DialogButton } from './Dialog'
import { XIcon } from './icons'

/** How to add GEM to an iPhone's Home Screen, which Safari doesn't let a page do itself. */
export default function IosInstallSheet({ onClose, onDone }: { onClose: () => void; onDone?: () => void }) {
  return (
    <Dialog variant="sheet" label="Add GEM to Home Screen" onClose={onClose}>
      <div className="p-6 space-y-5">
        <div className="flex items-center gap-2">
          <img src="/icon-192.png" alt="" className="w-8 h-8 rounded-xl" />
          <p className="flex-1 text-white font-semibold text-sm">Add GEM to Home Screen</p>
          <button type="button" onClick={onClose} aria-label="Close" className="h-11 w-11 -mr-3 flex items-center justify-center text-gray-400 hover:text-white">
            <XIcon className="w-5 h-5" />
          </button>
        </div>
        <ol className="space-y-4">
          <li className="flex items-start gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center mt-0.5">1</span>
            <div>
              <p className="text-sm text-gray-200">Tap the <strong className="text-white">Share</strong> button in Safari's toolbar</p>
              <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 bg-gray-800 rounded-lg">
                {/* iOS share icon */}
                <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                </svg>
                <span className="text-xs text-gray-300">Share</span>
              </div>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center mt-0.5">2</span>
            <p className="text-sm text-gray-200">Scroll down and tap <strong className="text-white">Add to Home Screen</strong></p>
          </li>
          <li className="flex items-start gap-3">
            <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center mt-0.5">3</span>
            <p className="text-sm text-gray-200">Tap <strong className="text-white">Add</strong> in the top-right corner</p>
          </li>
        </ol>
        <DialogButton className="w-full" onClick={() => { onClose(); onDone?.() }}>Got it</DialogButton>
      </div>
    </Dialog>
  )
}

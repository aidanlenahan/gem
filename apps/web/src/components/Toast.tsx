import { useToastStore } from '../hooks/useToast'
import { XIcon } from './icons'

const typeClasses = {
  success: 'bg-green-900 border-green-700 text-green-200',
  error: 'bg-red-900 border-red-700 text-red-200',
  info: 'bg-blue-900 border-blue-700 text-blue-200',
}

export default function ToastContainer() {
  const toasts = useToastStore((s) => s.toasts)
  const removeToast = useToastStore((s) => s.removeToast)

  // The live region stays in the page so screen readers notice what's added to it
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[calc(env(safe-area-inset-top)+4rem)] inset-x-3 sm:left-auto sm:right-4 sm:w-96 z-[100] flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.type === 'error' ? 'alert' : undefined}
          className={`pl-4 pr-1 rounded-xl border text-sm shadow-lg pointer-events-auto flex items-center justify-between gap-2 ${typeClasses[toast.type]}`}
        >
          <span className="py-3 min-w-0 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => removeToast(toast.id)}
            aria-label="Dismiss"
            className="h-11 w-11 shrink-0 flex items-center justify-center opacity-70 hover:opacity-100"
          >
            <XIcon />
          </button>
        </div>
      ))}
    </div>
  )
}

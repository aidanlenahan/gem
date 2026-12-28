import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import ModalOverlay from './ModalOverlay'

const WIDTHS = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg' }

interface DialogProps {
  onClose: () => void
  /** Read out by screen readers. Give either this or labelledBy. */
  label?: string
  labelledBy?: string
  /** A sheet slides up from the bottom, for menus on a phone. */
  variant?: 'center' | 'sheet'
  size?: keyof typeof WIDTHS
  /** Off for forms, where a stray tap shouldn't lose what was typed */
  backdropCloses?: boolean
  className?: string
  children: ReactNode
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'

/** Render it while open. Escape, the backdrop, and Tab all behave the way people expect. */
export default function Dialog({ onClose, label, labelledBy, variant = 'center', size = 'sm', backdropCloses = true, className = '', children }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose }, [onClose])

  useEffect(() => {
    const el = panel.current
    const opener = document.activeElement as HTMLElement | null
    // An autoFocus field already has focus. Otherwise focus the panel, not a field,
    // so the keyboard doesn't jump up.
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })

    const onKeyDown = (e: KeyboardEvent) => {
      // Only the dialog on top reacts
      const open = document.querySelectorAll('[aria-modal="true"]')
      if (!el || open[open.length - 1] !== el) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        close.current()
      } else if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
        const first = items[0]
        const last = items[items.length - 1]
        const at = document.activeElement
        if (!first) e.preventDefault()
        else if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus() }
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  const sheet = variant === 'sheet'
  return (
    <ModalOverlay
      className={`fixed inset-0 z-50 flex justify-center bg-black/60 dialog-backdrop ${sheet ? 'items-end' : 'items-center p-4'}`}
      onClick={(e) => { if (backdropCloses && e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`w-full max-h-full overflow-y-auto overscroll-contain bg-gray-900 border-gray-700 shadow-2xl focus:outline-none ${
          sheet ? 'max-w-lg rounded-t-2xl border-t pb-safe sheet-panel' : `${WIDTHS[size]} rounded-2xl border p-6 space-y-4 dialog-panel`
        } ${className}`}
      >
        {children}
      </div>
    </ModalOverlay>
  )
}

const BUTTONS = {
  primary: 'bg-indigo-600 hover:bg-indigo-500 text-white',
  danger: 'bg-red-700 hover:bg-red-600 text-white',
  quiet: 'text-gray-400 hover:text-white hover:bg-gray-800',
}

export function DialogButton({ tone = 'primary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof BUTTONS }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-11 px-4 rounded-xl text-sm font-medium transition-colors disabled:opacity-50 ${BUTTONS[tone]} ${className}`}
    />
  )
}

/** "Are you sure?" with a cancel button. */
export function ConfirmDialog({ title, body, confirmLabel, busy, onConfirm, onClose }: {
  title: string
  body?: ReactNode
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Dialog label={title} onClose={onClose}>
      <h2 className="text-lg font-bold text-white">{title}</h2>
      {body && <p className="text-sm text-gray-400">{body}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <DialogButton tone="quiet" onClick={onClose}>Cancel</DialogButton>
        <DialogButton tone="danger" onClick={onConfirm} disabled={busy}>{confirmLabel}</DialogButton>
      </div>
    </Dialog>
  )
}

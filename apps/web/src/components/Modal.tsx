import type { ReactNode } from 'react'
import Dialog from './Dialog'

interface ModalProps {
  open: boolean
  onClose: () => void
  label?: string
  children: ReactNode
}

export default function Modal({ open, onClose, label, children }: ModalProps) {
  if (!open) return null
  return <Dialog onClose={onClose} label={label} size="md">{children}</Dialog>
}

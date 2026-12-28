import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, CodeField, Section, TextField } from '../../components/form'
import { ChevronDownIcon } from '../../components/icons'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'

const post = <T,>(path: string, body: unknown, method = 'POST') => apiFetch<T>(path, { method, body: JSON.stringify(body) })

/** Runs a form's request once at a time and shows what went wrong. */
function useSubmit() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const submit = (action: () => Promise<void>, failure: string) => async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (err) {
      toast.error(getApiErrorMessage(err, failure))
    } finally {
      setBusy(false)
    }
  }
  return { busy, submit }
}

export default function AccountSection() {
  // Closing a row throws its form away, so passwords don't linger
  const [open, setOpen] = useState<'password' | 'email' | 'delete' | null>(null)
  const { user } = useAuthStore()
  const row = (id: NonNullable<typeof open>) => ({ open: open === id, onToggle: () => setOpen(open === id ? null : id) })
  const close = () => setOpen(null)

  return (
    <Section title="Account">
      <Birthdate />
      <div className="divide-y divide-gray-800 border-t border-gray-800">
        <Row title="Change password" {...row('password')}><PasswordForm onDone={close} /></Row>
        <Row title="Change email" detail={user?.email} {...row('email')}><EmailForm onDone={close} /></Row>
        <Row title="Delete account" danger {...row('delete')}><DeleteForm /></Row>
      </div>
    </Section>
  )
}

function Row({ title, detail, danger, open, onToggle, children }: {
  title: string
  detail?: string
  danger?: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={onToggle} className="w-full min-h-14 flex items-center justify-between gap-3 text-left">
        <span className="min-w-0">
          <span className={`block text-sm font-medium ${danger ? 'text-red-400' : 'text-white'}`}>{title}</span>
          {detail && <span className="block text-xs text-gray-500 truncate">{detail}</span>}
        </span>
        <ChevronDownIcon className={`w-4 h-4 shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="pb-4">{children}</div>}
    </div>
  )
}

function Birthdate() {
  const { user, setUser } = useAuthStore()
  const toast = useToast()
  const { busy, submit } = useSubmit()
  const [date, setDate] = useState('')
  const [latest] = useState(() => {
    const d = new Date()
    d.setFullYear(d.getFullYear() - 13)
    return d.toISOString().slice(0, 10)
  })
  if (!user) return null
  if (user.birthdateSet) {
    return <TextField label="Date of birth" hint="It can't be changed once set." type="date" value={user.birthdate?.slice(0, 10) ?? ''} disabled />
  }

  const save = submit(async () => {
    const data = await post<{ user: { birthdate?: string | null; birthdateSet?: boolean } }>('/users/me', { birthdate: date }, 'PATCH')
    setUser({ ...user, birthdate: data.user.birthdate ?? date, birthdateSet: data.user.birthdateSet ?? true })
    toast.success('Date of birth saved')
  }, 'Failed to save date of birth')

  return (
    <form onSubmit={save} className="flex items-end gap-3">
      <div className="flex-1">
        <TextField label="Date of birth (you can set it once)" type="date" value={date} onChange={(e) => setDate(e.target.value)} max={latest} required />
      </div>
      <Button type="submit" disabled={busy || !date}>Save</Button>
    </form>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const toast = useToast()
  const { busy, submit } = useSubmit()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const mismatch = again !== '' && next !== again

  const save = submit(async () => {
    await post('/auth/change-password', { currentPassword: current, newPassword: next })
    toast.success('Password updated')
    onDone()
  }, 'Failed to change password')

  return (
    <form onSubmit={save} className="space-y-3">
      <TextField label="Current password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
      <TextField label="New password" type="password" autoComplete="new-password" minLength={8} required value={next} onChange={(e) => setNext(e.target.value)} />
      <TextField label="New password again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
      {mismatch && <p role="alert" className="text-sm text-red-400">The new passwords don't match.</p>}
      <Button type="submit" disabled={busy || next !== again}>Update password</Button>
    </form>
  )
}

function EmailForm({ onDone }: { onDone: () => void }) {
  const { user, setUser } = useAuthStore()
  const toast = useToast()
  const { busy, submit } = useSubmit()
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [code, setCode] = useState('')

  const request = submit(async () => {
    await post('/auth/change-email', { password, newEmail: email })
    setCodeSent(true)
  }, 'Failed to start the email change')
  const verify = submit(async () => {
    const data = await post<{ newEmail: string }>('/auth/verify-email-change', { code })
    if (user) setUser({ ...user, email: data.newEmail })
    toast.success('Email address updated')
    onDone()
  }, 'Failed to verify the code')

  if (codeSent) {
    return (
      <form onSubmit={verify} className="space-y-3">
        <p className="text-sm text-gray-400">We sent a 6-digit code to <span className="text-gray-200">{email}</span>.</p>
        <CodeField value={code} onChange={setCode} />
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || code.length !== 6}>Confirm new email</Button>
          <Button tone="plain" onClick={() => setCodeSent(false)}>Back</Button>
        </div>
      </form>
    )
  }
  return (
    <form onSubmit={request} className="space-y-3">
      <TextField label="Your password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <TextField label="New email address" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button type="submit" disabled={busy}>Send code</Button>
    </form>
  )
}

function DeleteForm() {
  const { user, logout } = useAuthStore()
  const navigate = useNavigate()
  const toast = useToast()
  const { busy, submit } = useSubmit()
  const [password, setPassword] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [code, setCode] = useState('')

  const request = submit(async () => {
    await post('/auth/request-account-deletion', { password })
    setCodeSent(true)
  }, 'Failed to send the code')
  const confirm = submit(async () => {
    await post('/users/me', { code }, 'DELETE')
    logout()
    navigate('/home')
    toast.success('Your account has been deleted')
  }, 'Failed to delete the account')

  if (codeSent) {
    return (
      <form onSubmit={confirm} className="space-y-3">
        <p className="text-sm text-gray-400">
          We sent a 6-digit code to <span className="text-gray-200">{user?.email}</span>. Entering it deletes your account for good.
        </p>
        <CodeField value={code} onChange={setCode} />
        <div className="flex gap-2">
          <Button type="submit" tone="danger" disabled={busy || code.length !== 6}>Delete my account</Button>
          <Button tone="plain" onClick={() => setCodeSent(false)}>Back</Button>
        </div>
      </form>
    )
  }
  return (
    <form onSubmit={request} className="space-y-3">
      <p className="text-sm text-gray-400">This deletes your profile, your group memberships and what you've posted. It can't be undone.</p>
      <TextField label="Your password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit" tone="danger" disabled={busy || !password}>Send code</Button>
    </form>
  )
}

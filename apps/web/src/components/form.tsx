import { useId } from 'react'
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from 'react'

const FIELD = 'w-full min-h-11 bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 text-white text-sm placeholder-gray-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60'

type Labelled = { label: string; hint?: string }

export function TextField({ label, hint, className = '', ...props }: Labelled & ComponentProps<'input'>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-400 mb-1">{label}</label>
      <input id={id} type="text" {...props} className={`${FIELD} ${className}`} />
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  )
}

export function TextArea({ label, hint, className = '', ...props }: Labelled & ComponentProps<'textarea'>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-400 mb-1">{label}</label>
      <textarea id={id} rows={3} {...props} className={`${FIELD} resize-none ${className}`} />
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  )
}

/** The six digits that come by email. iPhone offers to fill them in. */
export function CodeField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <TextField
      label="Verification code"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={6}
      required
      placeholder="000000"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      className="max-w-36 text-center tracking-widest"
    />
  )
}

const TONES = {
  primary: 'bg-indigo-600 hover:bg-indigo-500 text-white',
  plain: 'bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200',
  danger: 'bg-red-700 hover:bg-red-600 text-white',
}

export function Button({ tone = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-11 px-4 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 ${TONES[tone]} ${className}`}
    />
  )
}

/** A name and explanation on the left, a control on the right. */
export function SettingRow({ title, body, children }: { title: string; body?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 min-h-11">
      <div className="min-w-0">
        <p className="text-sm text-gray-200">{title}</p>
        {body && <p className="text-xs text-gray-500 mt-0.5">{body}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function Section({ title, body, id, tone, children }: { title: string; body?: string; id?: string; tone?: 'danger'; children: ReactNode }) {
  return (
    <section id={id} className={`bg-gray-900 border rounded-xl p-5 space-y-4 ${tone ? 'border-red-900/60' : 'border-gray-800'}`}>
      <div>
        <h2 className={`text-base font-semibold ${tone ? 'text-red-400' : 'text-white'}`}>{title}</h2>
        {body && <p className="text-xs text-gray-500 mt-1">{body}</p>}
      </div>
      {children}
    </section>
  )
}

import { useState } from 'react'
import { Section } from '../../components/form'
import { useToast } from '../../hooks/useToast'
import { apiFetch, getApiErrorMessage } from '../../lib/api'
import { useAuthStore } from '../../stores/authStore'

const ACCENTS = [
  { id: 'indigo', label: 'Indigo', color: 'oklch(51.1% 0.262 276.966)' },
  { id: 'violet', label: 'Violet', color: 'oklch(54.1% 0.281 293.009)' },
  { id: 'sky', label: 'Sky', color: 'oklch(58.8% 0.158 241.966)' },
  { id: 'emerald', label: 'Emerald', color: 'oklch(59.6% 0.145 163.225)' },
  { id: 'rose', label: 'Rose', color: 'oklch(58.6% 0.253 17.585)' },
  { id: 'amber', label: 'Amber', color: 'oklch(66.6% 0.179 58.318)' },
]

export default function AppearanceSection() {
  const { user, setUser } = useAuthStore()
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  if (!user) return null

  // Stored as "dark" or "dark:rose"
  const saved = user.theme ?? 'dark'
  const [savedMode, accent = 'indigo'] = saved.split(':')
  const mode = savedMode === 'light' ? 'light' : 'dark'

  const save = async (nextMode: string, nextAccent: string) => {
    const theme = nextAccent === 'indigo' ? nextMode : `${nextMode}:${nextAccent}`
    if (theme === saved || saving) return
    setSaving(true)
    try {
      const data = await apiFetch<{ user: { theme?: string | null } }>('/users/me', { method: 'PATCH', body: JSON.stringify({ theme }) })
      setUser({ ...user, theme: data.user.theme ?? 'dark' })
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to save the theme'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Section title="Appearance">
      <div role="radiogroup" aria-label="Mode" className="grid grid-cols-2 rounded-xl bg-gray-800 p-1">
        {['dark', 'light'].map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            onClick={() => void save(m, accent)}
            disabled={saving}
            className={`min-h-11 rounded-lg text-sm font-medium capitalize transition-colors ${mode === m ? 'bg-indigo-600 text-white' : 'text-gray-300 hover:bg-gray-700'}`}
          >
            {m}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="Accent colour" className="flex gap-2 flex-wrap">
        {ACCENTS.map(({ id, label, color }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={accent === id}
            aria-label={label}
            title={label}
            onClick={() => void save(mode, id)}
            disabled={saving}
            className={`flex items-center justify-center h-11 w-11 rounded-lg bg-gray-800 hover:bg-gray-700 transition-colors ${accent === id ? 'ring-2 ring-white/60' : ''}`}
          >
            <span aria-hidden="true" className="w-5 h-5 rounded-full" style={{ backgroundColor: color }} />
          </button>
        ))}
      </div>
    </Section>
  )
}

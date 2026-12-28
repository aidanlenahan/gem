import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Section } from '../components/form'
import PageToolbar from '../components/PageToolbar'
import { useAuthStore } from '../stores/authStore'
import AccountSection from './settings/AccountSection'
import AppearanceSection from './settings/AppearanceSection'
import DurationsSection from './settings/DurationsSection'
import MutedPeopleSection from './settings/MutedPeopleSection'
import ProfileSection from './settings/ProfileSection'
import TagsSection from './settings/TagsSection'

type InstallEvent = Event & { prompt: () => Promise<void> }

export default function SettingsPage() {
  const user = useAuthStore((s) => s.user)

  useEffect(() => {
    document.title = 'Settings — GEM'
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [])

  return (
    <div className="px-4 py-6 sm:p-6 max-w-2xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <PageToolbar backTo="/groups" />
      </div>
      <ProfileSection />
      <AppearanceSection />
      <Link to="/settings/notifications" className="block bg-gray-900 border border-gray-800 rounded-xl p-5 hover:border-indigo-600 transition-colors">
        <span className="flex items-center justify-between text-base font-semibold text-white">Notifications <span aria-hidden="true" className="text-gray-500">›</span></span>
        <span className="block text-xs text-gray-500 mt-1">What you hear about, by push and by email</span>
      </Link>
      <TagsSection />
      <MutedPeopleSection />
      <DurationsSection />
      {!user?.isDemo && <AccountSection />}
      <InstallSection />
    </div>
  )
}

function InstallSection() {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null)

  useEffect(() => {
    const keep = (e: Event) => {
      e.preventDefault()
      setPrompt(e as InstallEvent)
    }
    window.addEventListener('beforeinstallprompt', keep)
    return () => window.removeEventListener('beforeinstallprompt', keep)
  }, [])

  // Only some browsers can install from a button. iPhones get their own steps under Notifications.
  if (!prompt) return null
  return (
    <Section title="Install GEM">
      <Button onClick={() => { void prompt.prompt(); setPrompt(null) }}>Install</Button>
    </Section>
  )
}

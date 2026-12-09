import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuthStore } from '../stores/authStore'

const features = [
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    title: 'Private groups',
    description: 'Create invite-only spaces for your crew. Only the people you trust.',
  },
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
    title: 'Event planning',
    description: 'Create events, send invites and track RSVPs without scrolling a group chat.',
  },
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
      </svg>
    ),
    title: 'Group channels',
    description: 'Ongoing chats by topic, like #general or #trips, kept separate from events.',
  },
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
    title: 'Photo sharing',
    description: 'Share moments from your events in one place, not scattered across apps.',
  },
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
      </svg>
    ),
    title: 'Notifications',
    description: 'Push alerts for new events, messages and RSVPs, on your home screen.',
  },
  {
    icon: (
      <svg xmlns="http://www.w3.org/2000/svg" className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
      </svg>
    ),
    title: 'Works everywhere',
    description: 'Install as a PWA on iOS or Android. No app store needed.',
  },
]

export default function LandingPage() {
  const { user } = useAuthStore()

  useEffect(() => {
    document.title = 'GEM — Group Event Manager'
  }, [])

  return (
    <div>
      {/* Hero — copy left, a live-looking event card right */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-12 sm:pt-20 pb-16 sm:pb-24 grid lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] gap-12 lg:gap-16 items-center">
        <div>
          <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight text-gray-100 leading-[1.05] text-balance">
            Plans that actually happen
          </h1>
          <p className="mt-5 text-lg sm:text-xl text-gray-400 max-w-xl leading-relaxed">
            Events, RSVPs, group chat and photos in one private space for your friends. No public feed, no app store.
          </p>
          <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
            {user ? (
              <Link
                to="/groups"
                className="inline-flex justify-center px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
              >
                Open GEM
              </Link>
            ) : (
              <>
                <Link
                  to="/register"
                  className="inline-flex justify-center px-6 py-3 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                >
                  Create account
                </Link>
                <Link
                  to="/demo"
                  className="inline-flex justify-center py-3 text-sm font-semibold text-indigo-300 hover:text-indigo-200 transition-colors"
                >
                  Try the 5-minute demo →
                </Link>
              </>
            )}
          </div>
          <p className="mt-6 text-sm text-gray-500">
            In beta: sign-up needs an invite code.{' '}
            <Link to="/contact" className="underline underline-offset-2 hover:text-gray-300">Request one</Link>
          </p>
        </div>

        {/* Product preview — a static rendering of a real GEM event card */}
        <div role="img" aria-label="Example GEM event: a trail run with RSVPs and group chat" className="relative">
          <div className="rounded-2xl bg-gray-900 border border-gray-800 shadow-2xl shadow-black/40 overflow-hidden">
            <div className="p-5 border-b border-gray-800">
              <p className="text-xs font-medium text-indigo-300">Weekend Hiking Club</p>
              <p className="mt-1 text-lg font-semibold text-gray-100">Sunset Peak Trail Run</p>
              <p className="mt-1 text-sm text-gray-400">Sat, Dec 13 · 8:30 AM · Sunset Peak Trailhead</p>
              <div className="mt-4 grid grid-cols-3 rounded-xl bg-gray-800 p-1 text-sm font-medium">
                <span className="text-center py-1.5 rounded-lg bg-indigo-600 text-white">Going</span>
                <span className="text-center py-1.5 text-gray-400">Maybe</span>
                <span className="text-center py-1.5 text-gray-400">Can’t go</span>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <div className="flex -space-x-2">
                  {['A', 'J', 'M', 'S'].map((l, i) => (
                    <span key={l} className={`w-7 h-7 rounded-full border-2 border-gray-900 flex items-center justify-center text-[11px] font-bold text-white ${['bg-indigo-600', 'bg-emerald-700', 'bg-rose-700', 'bg-amber-800'][i]}`}>{l}</span>
                  ))}
                </div>
                <span className="text-sm text-gray-400">6 going · 2 maybe</span>
              </div>
            </div>
            <div className="p-5 space-y-3 text-sm">
              <div className="flex gap-2.5">
                <span className="w-7 h-7 shrink-0 rounded-full bg-emerald-700 flex items-center justify-center text-[11px] font-bold text-white">J</span>
                <p className="rounded-2xl rounded-tl-sm bg-gray-800 px-3 py-2 text-gray-200">Trail map is in the event details. Meet at the lot?</p>
              </div>
              <div className="flex gap-2.5 justify-end">
                <p className="rounded-2xl rounded-tr-sm bg-indigo-600 px-3 py-2 text-white">7am works. Bringing coffee.</p>
              </div>
              <div className="flex gap-2.5">
                <span className="w-7 h-7 shrink-0 rounded-full bg-rose-700 flex items-center justify-center text-[11px] font-bold text-white">M</span>
                <p className="rounded-2xl rounded-tl-sm bg-gray-800 px-3 py-2 text-gray-200">I’ll post photos after 📸</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features — a plain two-column list, not a grid of identical cards */}
      <section className="border-t border-gray-800/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 sm:py-20 grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-10 lg:gap-16">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold text-gray-100 tracking-tight">Built for a group, not an audience</h2>
            <p className="mt-3 text-gray-400">GEM is for the 5 to 200 people you actually make plans with.</p>
          </div>
          <dl className="grid sm:grid-cols-2 gap-x-10 gap-y-8">
            {features.map((f) => (
              <div key={f.title} className="flex gap-4">
                <div className="shrink-0 text-indigo-400 mt-0.5" aria-hidden="true">{f.icon}</div>
                <div>
                  <dt className="font-semibold text-gray-100">{f.title}</dt>
                  <dd className="mt-1 text-sm text-gray-400 leading-relaxed">{f.description}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* CTA Banner */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 pb-24">
        <div className="relative overflow-hidden rounded-3xl bg-indigo-600 p-10 text-center">
          <h2 className="relative text-2xl sm:text-3xl font-bold text-white">
            Bring your group over
          </h2>
          <p className="relative mt-2 text-indigo-100 text-sm">
            Create an account with a beta invite code, then invite everyone with one link.
          </p>
          <div className="relative mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            {user ? (
              <Link
                to="/groups"
                className="px-6 py-3 rounded-xl text-sm font-semibold bg-white text-indigo-600 hover:bg-indigo-50 transition-colors"
              >
                Open App
              </Link>
            ) : (
              <>
                <Link
                  to="/register"
                  className="px-6 py-3 rounded-xl text-sm font-semibold bg-white text-indigo-600 hover:bg-indigo-50 transition-colors"
                >
                  Create account
                </Link>
                <Link
                  to="/contact"
                  className="px-6 py-3 rounded-xl text-sm font-semibold text-white border border-white/40 hover:bg-white/10 transition-colors"
                >
                  Request a code
                </Link>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

import { useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '../../components/EmptyState'
import EventCard from '../../components/EventCard'
import { XIcon } from '../../components/icons'
import { EventCardSkeleton } from '../../components/Skeleton'
import { useDeleteEvent, useEvents } from '../../hooks/useEvents'
import { useToast } from '../../hooks/useToast'
import CalendarDialog from './CalendarDialog'

type EventSummary = {
  id: string
  title: string
  details?: string | null
  dateTime: string
  endsAt?: string | null
  location?: string | null
  isPrivate?: boolean
  tags?: Array<{ id: string; name: string; color?: string | null }>
  rsvps?: Array<{ status: string }>
}

function AdminEventCard({ event, canDelete, layout }: { event: EventSummary; canDelete: boolean; layout?: 'grid' | 'list' }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const toast = useToast()
  const deleteEvent = useDeleteEvent(event.id)

  const handleDelete = async () => {
    try {
      await deleteEvent.mutateAsync()
      toast.success('Event deleted')
    } catch {
      toast.error('Failed to delete event')
    }
  }

  return (
    <div className="relative group/card">
      <EventCard event={event} layout={layout} />
      {canDelete && (
        <div className="absolute top-2 right-2 flex gap-1">
          {confirmDelete ? (
            <>
              <button
                onClick={handleDelete}
                disabled={deleteEvent.isPending}
                className="text-xs min-h-9 min-w-9 px-2.5 rounded-lg flex items-center justify-center bg-red-900 text-red-200 hover:bg-red-800 transition-colors disabled:opacity-50"
              >
                Delete
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="text-xs min-h-9 min-w-9 px-2.5 rounded-lg flex items-center justify-center bg-gray-800 text-gray-400 hover:bg-gray-700 transition-colors"
              >
                Cancel
              </button>
            </>
          ) : (
            <button aria-label="Delete"
              onClick={(e) => { e.preventDefault(); setConfirmDelete(true) }}
              className="text-xs min-h-9 min-w-9 px-2.5 rounded-lg flex items-center justify-center bg-gray-900/80 border border-gray-700 text-red-400 hover:bg-red-900/30 transition-colors opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <XIcon className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default function EventsTab({ groupId, isAdmin }: { groupId: string; isAdmin: boolean }) {
  const { data, isLoading } = useEvents(groupId)
  const events: EventSummary[] = data?.events ?? []
  const [eventLayout, setEventLayout] = useState<'grid' | 'list'>(() =>
    localStorage.getItem('gem:eventLayout') === 'list' ? 'list' : 'grid',
  )
  const [showPastEvents, setShowPastEvents] = useState(false)
  const [eventSearch, setEventSearch] = useState('')
  const [showCalendar, setShowCalendar] = useState(false)

  const now = new Date()
  const q = eventSearch.trim().toLowerCase()
  const filterEvent = (e: EventSummary) => {
    if (!q) return true
    const dateStr = new Date(e.dateTime).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).toLowerCase()
    return (
      e.title.toLowerCase().includes(q) ||
      (e.details?.toLowerCase().includes(q) ?? false) ||
      dateStr.includes(q) ||
      (e.tags?.some((t) => t.name.toLowerCase().includes(q)) ?? false)
    )
  }
  const upcomingEvents = (events).filter((e) =>
    (e.endsAt ? new Date(e.endsAt) > now : new Date(e.dateTime) > now) && filterEvent(e)
  )
  const pastEvents = (events).filter((e) =>
    (e.endsAt ? new Date(e.endsAt) <= now : new Date(e.dateTime) <= now) && filterEvent(e)
  )

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative flex-1 basis-full sm:basis-0">
          <svg xmlns="http://www.w3.org/2000/svg" className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500 pointer-events-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-4.35-4.35" />
          </svg>
          <input
            type="search"
            value={eventSearch}
            onChange={(e) => setEventSearch(e.target.value)}
            aria-label="Search events"
            placeholder="Search by name, tag, date…"
            className="w-full pl-9 pr-3 h-11 rounded-xl bg-gray-900 border border-gray-700 text-gray-200 placeholder-gray-500 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>
        <Link
          to={`/groups/${groupId}/events/new`}
          className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 min-h-11 flex items-center rounded-xl text-sm font-semibold transition-colors whitespace-nowrap"
        >
          + Create Event
        </Link>
        {/* View toggle */}
        <div className="flex items-center rounded-xl border border-gray-700 overflow-hidden shrink-0 ml-auto">
          <button
            type="button"
            onClick={() => { setEventLayout('grid'); localStorage.setItem('gem:eventLayout', 'grid') }}
            title="Grid view"
            aria-label="Grid view"
            aria-pressed={eventLayout === 'grid'}
            className={`h-11 w-11 flex items-center justify-center transition-colors ${eventLayout === 'grid' ? 'bg-gray-700 text-white' : 'bg-gray-800 text-gray-400 hover:text-gray-200'}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => { setEventLayout('list'); localStorage.setItem('gem:eventLayout', 'list') }}
            title="List view"
            aria-label="List view"
            aria-pressed={eventLayout === 'list'}
            className={`h-11 w-11 flex items-center justify-center transition-colors ${eventLayout === 'list' ? 'bg-gray-700 text-white' : 'bg-gray-800 text-gray-400 hover:text-gray-200'}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowCalendar(true)}
          title="Subscribe to calendar"
          aria-label="Subscribe to calendar"
          className="h-11 w-11 flex items-center justify-center rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-gray-200 transition-colors shrink-0"
        >
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </button>
      </div>
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => <EventCardSkeleton key={i} />)}
        </div>
      ) : events.length === 0 ? (
        <EmptyState
          icon={
            <svg className="w-16 h-16" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="8" y="12" width="48" height="44" rx="5"/>
              <line x1="8" y1="26" x2="56" y2="26"/>
              <line x1="20" y1="6" x2="20" y2="18"/>
              <line x1="44" y1="6" x2="44" y2="18"/>
              <circle cx="22" cy="37" r="2" fill="currentColor" stroke="none"/>
              <circle cx="32" cy="37" r="2" fill="currentColor" stroke="none"/>
              <circle cx="42" cy="37" r="2" fill="currentColor" stroke="none"/>
              <circle cx="22" cy="47" r="2" fill="currentColor" stroke="none"/>
              <circle cx="32" cy="47" r="2" fill="currentColor" stroke="none"/>
            </svg>
          }
          title="No events yet"
          description="Create the first event for this group."
          action={
            <Link
              to={`/groups/${groupId}/events/new`}
              className="bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2 rounded-xl text-sm font-semibold"
            >
              Create Event
            </Link>
          }
        />
      ) : (
        <>
          {upcomingEvents.length > 0 ? (
            <div className={eventLayout === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'flex flex-col gap-1.5'}>
              {upcomingEvents.map((event) => (
                <AdminEventCard
                  key={event.id}
                  event={event}
                  canDelete={isAdmin}
                  layout={eventLayout}
                />
              ))}
            </div>
          ) : (
            <p className="text-gray-500 text-sm mb-4">No upcoming events.</p>
          )}
          {pastEvents.length > 0 && (
            <div className="mt-6">
              <button
                type="button"
                onClick={() => setShowPastEvents((s) => !s)}
                className="flex items-center gap-2 text-sm text-gray-400 hover:text-gray-200 transition-colors mb-3"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className={`h-4 w-4 transition-transform ${showPastEvents ? 'rotate-180' : ''}`}
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
                </svg>
                Past Events ({pastEvents.length})
              </button>
              {showPastEvents && (
                <div className={`opacity-60 ${eventLayout === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'flex flex-col gap-1.5'}`}>
                  {pastEvents.map((event) => (
                    <AdminEventCard
                      key={event.id}
                      event={event}
                      canDelete={isAdmin}
                      layout={eventLayout}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {showCalendar && <CalendarDialog groupId={groupId} onClose={() => setShowCalendar(false)} />}
    </div>
  )
}

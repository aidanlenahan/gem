import { useEffect, useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import Avatar from '../components/Avatar'
import { ConfirmDialog } from '../components/Dialog'
import { CopyIcon, EditIcon, LockIcon } from '../components/icons'
import PageToolbar from '../components/PageToolbar'
import Spinner from '../components/Spinner'
import TagBadge from '../components/TagBadge'
import { useDeleteEvent, useEvent, useEventAttendance, useEventRating, useRsvp } from '../hooks/useEvents'
import type { EventRecord, EventTag } from '../hooks/useEvents'
import { useGroupMembers, useGroups } from '../hooks/useGroups'
import { useIsOnline } from '../hooks/useIsOnline'
import { useToast } from '../hooks/useToast'
import { getApiErrorMessage, resolveApiBaseUrl } from '../lib/api'
import { durationInMinutes, isoToDatetimeLocal } from '../lib/eventTime'
import { useAuthStore } from '../stores/authStore'
import EditEventDialog from './event/EditEventDialog'
import EventMedia from './event/EventMedia'
import InviteDialog from './event/InviteDialog'
import SaveTemplateDialog from './event/SaveTemplateDialog'

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function buildGoogleCalLink(event: EventRecord): string {
  const start = new Date(event.dateTime).toISOString().replace(/[-:]/g, '').replace('.000', '')
  const end = event.endsAt
    ? new Date(event.endsAt).toISOString().replace(/[-:]/g, '').replace('.000', '')
    : start
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${start}/${end}`,
    details: event.details ?? '',
    location: event.location ?? '',
  })
  return `https://calendar.google.com/calendar/render?${params}`
}

export default function EventPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const { data: groupsData } = useGroups()
  const navigate = useNavigate()
  const currentUser = useAuthStore((s) => s.user)
  const toast = useToast()

  const {
    data: eventResponse,
    isLoading,
    isError: eventError,
    error: eventErrorDetails,
    refetch: refetchEvent,
  } = useEvent(eventId!)
  const { data: attendance } = useEventAttendance(eventId!)
  const rsvp = useRsvp(eventId!)
  const rating = useEventRating(eventId!)

  const deleteEvent = useDeleteEvent(eventId!)
  const [dialog, setDialog] = useState<'edit' | 'invites' | 'template' | 'delete' | null>(null)
  const closeDialog = () => setDialog(null)
  const isOnline = useIsOnline()
  const event = eventResponse?.event
  const isAdmin = eventResponse?.isAdmin ?? false

  useEffect(() => {
    if (!event?.title) return
    document.title = `${event.title} — GEM`
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [event?.title])
  const isCreator = eventResponse?.isCreator ?? false
  const canInvite = isAdmin || isCreator

  const { data: groupMembersData } = useGroupMembers(event?.groupId ?? '', { enabled: !!event?.groupId })
  const isMember = (groupMembersData?.members ?? []).some((m) => m.userId === currentUser?.id && m.status === 'active')
  const canDuplicate = isAdmin || isCreator || isMember
  const eventTags = event?.tags ?? []

  const handleDuplicate = () => {
    if (!event) return
    navigate(`/groups/${event.groupId}/events/new`, {
      state: {
        prefill: {
          title: event.title,
          details: event.details ?? '',
          dateTime: isoToDatetimeLocal(event.dateTime),
          durationMinutes: durationInMinutes(event) ?? 60,
          location: event.location ?? '',
          maxAttendees: event.maxAttendees != null ? String(event.maxAttendees) : '',
          isPrivate: event.isPrivate ?? false,
          tagIds: event.tags?.map((t) => t.id) ?? [],
        },
      },
    })
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="text-indigo-400" />
      </div>
    )
  }

  if (eventError && !event) {
    return (
      <div className="flex flex-col items-center py-16 gap-3 text-gray-400">
        <p>{!isOnline ? 'You are offline and there is no cached data.' : getApiErrorMessage(eventErrorDetails, 'Failed to load event.')}</p>
        {isOnline && (
          <button
            onClick={() => refetchEvent()}
            className="px-4 py-2 rounded-xl bg-gray-800 text-gray-200 text-sm hover:bg-gray-700 transition-colors"
          >
            Try again
          </button>
        )}
      </div>
    )
  }

  if (!event) {
    return <div className="p-6 text-gray-400">Event not found</div>
  }

  const handleRsvp = (status: 'yes' | 'no' | 'maybe') => {
    if (status !== myRsvp) rsvp.mutate(status)
  }

  const counts = attendance?.counts ?? { yes: 0, no: 0, maybe: 0 }
  const isFull = !!event.maxAttendees && counts.yes >= event.maxAttendees
  const myRsvp = attendance?.attendees?.find((a) => a.user.id === currentUser?.id)?.status

  const handleIcsDownload = async () => {
    const res = await fetch(`${resolveApiBaseUrl()}/events/${eventId}/calendar.ics`, {
      credentials: 'include',
    })
    if (!res.ok) { toast.error('Failed to download calendar file'); return }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `gem-event-${eventId}.ics`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="w-full min-w-0 px-4 py-6 sm:p-6 max-w-5xl mx-auto">
      {eventError && !isOnline && (
        <div className="mb-4 px-4 py-2 rounded-xl bg-yellow-900/40 border border-yellow-700 text-yellow-300 text-sm">
          You are offline. Showing cached data.
        </div>
      )}
      {/* Event Header */}
      <Link to={`/groups/${event.groupId}`} className="inline-flex items-center gap-1 mb-2 -ml-1 px-1 py-1 rounded-md text-sm text-gray-400 hover:text-gray-200 transition-colors">
        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        {groupsData?.groups?.find((g) => g.id === event.groupId)?.name ?? 'Back to group'}
      </Link>
      <div className="mb-6">
        <div className="flex flex-col-reverse sm:flex-row sm:items-start sm:justify-between gap-3">
          <h1 className="text-2xl font-bold text-white flex items-center gap-2 min-w-0">
            {event.isPrivate && <LockIcon className="w-5 h-5 text-gray-500 shrink-0" />}
            {event.title}
          </h1>
          <div className="flex items-center gap-1 shrink-0">
            {canDuplicate && (
              <>
                <button
                  onClick={() => setDialog('template')}
                  className="h-11 w-11 flex items-center justify-center rounded-xl bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700 transition-colors"
                  aria-label="Save as template"
                  title="Save as template"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h8l4 4v12a2 2 0 01-2 2H7a2 2 0 01-2-2V5z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 3v4h-6V3M9 13h6M9 17h4" />
                  </svg>
                </button>
                <button
                  onClick={handleDuplicate}
                  className="h-11 w-11 flex items-center justify-center rounded-xl bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700 transition-colors"
                  aria-label="Duplicate event"
                >
                  <CopyIcon />
                </button>
              </>
            )}
            {(isAdmin || isCreator) && (
              <>
                <button
                  onClick={() => setDialog('edit')}
                  className="h-11 w-11 flex items-center justify-center rounded-xl bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-700 transition-colors"
                  aria-label="Edit event"
                >
                  <EditIcon />
                </button>
                <button
                  onClick={() => setDialog('delete')}
                  className="h-11 w-11 flex items-center justify-center rounded-xl bg-gray-800 text-gray-400 hover:text-red-400 hover:bg-gray-700 transition-colors"
                  aria-label="Delete event"
                  title="Delete event"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </>
            )}
            <PageToolbar showBack={false} />
          </div>
        </div>
        <p className="text-gray-400 mt-1">{formatDate(event.dateTime)}</p>
        {event.endsAt && (
          <p className="text-gray-500 text-sm">Until {formatDate(event.endsAt)}</p>
        )}
        {event.location && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="text-gray-400 text-sm">{event.location}</p>
            <span className="text-gray-600 text-xs">·</span>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(event.location)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="py-2 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              Google Maps
            </a>
            <span className="text-gray-600 text-xs">·</span>
            <a
              href={`https://maps.apple.com/?q=${encodeURIComponent(event.location)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="py-2 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              Apple Maps
            </a>
            <span className="text-gray-600 text-xs">·</span>
            <a
              href={`https://waze.com/ul?q=${encodeURIComponent(event.location)}&navigate=yes`}
              target="_blank"
              rel="noopener noreferrer"
              className="py-2 text-sm text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              Waze
            </a>
          </div>
        )}
        {event.details && <p className="text-gray-300 mt-3">{event.details}</p>}
        {eventTags.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-3">
            {eventTags.map((tag: EventTag) => (
              <TagBadge key={tag.id} name={tag.name} color={tag.color} />
            ))}
          </div>
        )}
        {event.isPrivate && (
          <button
            onClick={() => setDialog('invites')}
            className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-600 text-white text-sm font-semibold transition-colors"
          >
            Invited Members
          </button>
        )}
      </div>

      {/* RSVP + Attendance */}
      <section aria-label="RSVP and attendance" className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mb-6">
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <span id="rsvp-label" className="text-sm font-medium text-gray-300">Are you going?</span>
          <div role="radiogroup" aria-labelledby="rsvp-label" className="grid grid-cols-3 rounded-xl bg-gray-800 p-1 w-full sm:w-auto sm:min-w-[20rem]">
          {([['yes', 'Going'], ['maybe', 'Maybe'], ['no', 'Can’t go']] as const).map(([status, label]) => {
            const selected = myRsvp === status
            return (
              <button
                key={status}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => handleRsvp(status)}
                disabled={rsvp.isPending || (status === 'yes' && isFull && !selected)}
                className={`px-3 min-h-11 rounded-lg text-sm font-medium transition-colors disabled:opacity-60 ${
                  selected ? 'bg-indigo-600 text-white shadow-sm' : 'text-gray-300 hover:text-white hover:bg-gray-700'
                }`}
              >
                {label}
              </button>
            )
          })}
          </div>
        </div>
        <div className="flex gap-4 text-sm text-gray-400">
          <span>
            {counts.yes}{event.maxAttendees ? ` of ${event.maxAttendees}` : ''} going
            {isFull && <strong className="ml-2 text-amber-400">Full</strong>}
          </span>
          <span>{counts.maybe} maybe</span>
          <span>{counts.no} can't go</span>
        </div>
        {attendance?.attendees && (
          <div className="flex flex-wrap gap-2 mt-3">
            {attendance.attendees
              .filter((a) => a.status === 'yes')
              .map((a) => (
                <Avatar key={a.user.id} name={a.user.name} avatarUrl={a.user.avatarUrl} size="sm" title={`${a.user.name} (going)`} />
              ))}
            {attendance.attendees
              .filter((a) => a.status === 'maybe')
              .map((a) => (
                <Avatar key={a.user.id} name={a.user.name} avatarUrl={a.user.avatarUrl} size="sm" title={`${a.user.name} (maybe)`} />
              ))}
            {attendance.attendees
              .filter((a) => a.status === 'no')
              .map((a) => (
                <Avatar key={a.user.id} name={a.user.name} avatarUrl={a.user.avatarUrl} size="sm" title={`${a.user.name} (can't go)`} />
              ))}
          </div>
        )}
      </section>

      {/* Calendar Links */}
      <div className="flex flex-wrap gap-3 mb-6">
        <button
          type="button"
          onClick={handleIcsDownload}
          className="px-4 min-h-11 inline-flex items-center rounded-xl bg-gray-800 text-gray-300 text-sm hover:bg-gray-700 transition-colors"
        >
          Download .ics
        </button>
        <a
          href={buildGoogleCalLink(event)}
          target="_blank"
          rel="noopener noreferrer"
          className="px-4 min-h-11 inline-flex items-center rounded-xl bg-gray-800 text-gray-300 text-sm hover:bg-gray-700 transition-colors"
        >
          Add to Google Calendar
        </a>
      </div>

      {/* Rating */}
      <section aria-label="Event rating" className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mb-6">
        <div className="flex items-center justify-between mb-2">
          <p className="text-sm text-gray-300">Rate this event</p>
          {event.avgRating != null && (
            <span className="text-sm text-gray-400">
              Avg: <span className="text-amber-400 font-semibold">{event.avgRating.toFixed(1)}</span>
              <span className="text-gray-600 text-xs ml-1">({event.ratingCount} rating{event.ratingCount !== 1 ? 's' : ''})</span>
            </span>
          )}
        </div>
        <div role="group" aria-label="Rate this event" className="flex -ml-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              onClick={() => rating.mutate(n)}
              aria-label={`Rate ${n} star${n > 1 ? 's' : ''}`}
              aria-pressed={n === event.myRating}
              disabled={rating.isPending}
              className={`h-11 w-10 flex items-center justify-center rounded-md transition-transform hover:scale-110 disabled:opacity-50 ${
                n <= (event.myRating ?? 0) ? 'text-amber-400' : 'text-gray-600 hover:text-amber-300'
              }`}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M11.48 3.5a.56.56 0 0 1 1.04 0l2.13 5.11a.56.56 0 0 0 .48.35l5.52.44c.5.04.7.66.32.99l-4.2 3.6a.56.56 0 0 0-.18.56l1.28 5.39a.56.56 0 0 1-.84.61l-4.73-2.89a.56.56 0 0 0-.59 0l-4.73 2.89a.56.56 0 0 1-.84-.61l1.28-5.39a.56.56 0 0 0-.18-.56l-4.2-3.6a.56.56 0 0 1 .32-.99l5.52-.44a.56.56 0 0 0 .48-.35l2.12-5.11Z" />
              </svg>
            </button>
          ))}
          {event.myRating != null && (
            <span className="text-xs text-gray-500 self-center ml-1">Your rating: {event.myRating} of 5</span>
          )}
        </div>
      </section>

      <EventMedia eventId={event.id} isAdmin={isAdmin} />

      {dialog === 'edit' && <EditEventDialog event={event} onClose={closeDialog} />}
      {dialog === 'invites' && <InviteDialog eventId={event.id} groupId={event.groupId} canInvite={canInvite} onClose={closeDialog} />}
      {dialog === 'template' && <SaveTemplateDialog event={event} onClose={closeDialog} />}
      {dialog === 'delete' && (
        <ConfirmDialog
          title="Delete event?"
          body={<>This deletes <strong className="text-white">{event.title}</strong> with all its RSVPs and photos. It cannot be undone.</>}
          confirmLabel={deleteEvent.isPending ? 'Deleting…' : 'Delete'}
          busy={deleteEvent.isPending}
          onClose={closeDialog}
          onConfirm={() => deleteEvent.mutate(undefined, { onSuccess: () => navigate(`/groups/${event.groupId}`) })}
        />
      )}
    </div>
  )
}


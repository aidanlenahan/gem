import { useEffect, useRef, useState } from 'react'
import { useParams, Link, useSearchParams } from 'react-router-dom'
import EmptyState from '../components/EmptyState'
import PageToolbar from '../components/PageToolbar'
import { EventCardSkeleton } from '../components/Skeleton'
import { useGroup, useGroupMembers } from '../hooks/useGroups'
import { useIsOnline } from '../hooks/useIsOnline'
import { ApiError, getApiErrorMessage } from '../lib/api'
import { useAuthStore } from '../stores/authStore'
import ChannelsTab from './group/ChannelsTab'
import EventsTab from './group/EventsTab'
import MediaTab from './group/MediaTab'
import MembersTab from './group/MembersTab'
import PollsTab from './group/PollsTab'

const TABS = ['events', 'channels', 'polls', 'media', 'members'] as const
type Tab = (typeof TABS)[number]

/** The group's header and tabs. Each tab loads its own data, and only once it's opened. */
export default function GroupPage() {
  const { groupId } = useParams<{ groupId: string }>()
  return <Group key={groupId} groupId={groupId!} />
}

function Group({ groupId }: { groupId: string }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = TABS.find((tab) => tab === searchParams.get('tab')) ?? 'events'
  const setActiveTab = (tab: Tab) => setSearchParams({ tab }, { replace: true })
  const tabScrollRef = useRef<HTMLDivElement>(null)
  const [tabCanScrollLeft, setTabCanScrollLeft] = useState(false)
  const [tabCanScrollRight, setTabCanScrollRight] = useState(false)
  const isOnline = useIsOnline()
  const currentUser = useAuthStore((s) => s.user)

  const {
    data: groupData,
    isLoading: groupLoading,
    isError: groupError,
    error: groupErrorDetails,
    refetch: refetchGroup,
  } = useGroup(groupId)
  const { data: membersData } = useGroupMembers(groupId)
  const group = groupData?.group
  const myRole = membersData?.members.find((m) => m.userId === currentUser?.id)?.role
  const isOwner = myRole === 'owner'
  const isAdmin = isOwner || myRole === 'admin'

  useEffect(() => {
    if (!group?.name) return
    document.title = `${group.name} — GEM`
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [group?.name])

  useEffect(() => {
    const el = tabScrollRef.current
    if (!el) return
    const update = () => {
      setTabCanScrollLeft(el.scrollLeft > 0)
      setTabCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 1)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [groupLoading])

  if (groupLoading) {
    return (
      <div className="space-y-2 px-4 pt-4">
        {Array.from({ length: 3 }).map((_, i) => <EventCardSkeleton key={i} />)}
      </div>
    )
  }

  if (groupError && !group) {
    return (
      <div className="flex flex-col items-center py-16 gap-3 text-gray-400">
        <p>{!isOnline ? 'You are offline and there is no cached data.' : (groupErrorDetails instanceof ApiError && groupErrorDetails.code === 'MEMBERSHIP_PENDING' ? groupErrorDetails.message : getApiErrorMessage(groupErrorDetails, 'Failed to load group.'))}</p>
        {isOnline && (
          <button
            onClick={() => refetchGroup()}
            className="px-4 py-2 rounded-xl bg-gray-800 text-gray-200 text-sm hover:bg-gray-700 transition-colors"
          >
            Try again
          </button>
        )}
      </div>
    )
  }

  if (!group) {
    return (
      <EmptyState title="Group not found" description="This group does not exist or you don't have access." />
    )
  }

  const memberCount = group._count?.memberships ?? 0
  const tabs: { key: Tab; label: string }[] = [
    { key: 'events', label: 'Events' },
    { key: 'channels', label: 'Chat' },
    { key: 'polls', label: 'Polls' },
    { key: 'media', label: 'Photos' },
    { key: 'members', label: `Members (${memberCount})` },
  ]

  return (
    <div className="w-full min-w-0 px-4 py-6 sm:p-6 max-w-5xl mx-auto">
      {groupError && !isOnline && (
        <div className="mb-4 px-4 py-2 rounded-xl bg-yellow-900/40 border border-yellow-700 text-yellow-300 text-sm">
          You are offline. Showing cached data.
        </div>
      )}
      {/* Group Header */}
      <Link to="/groups" className="inline-flex items-center gap-1 mb-2 -ml-1 px-1 min-h-11 rounded-md text-sm text-gray-400 hover:text-gray-200 transition-colors">
        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
        Groups
      </Link>
      <div className="mb-6 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-white">{group.name}</h1>
          {group.description && <p className="text-gray-400 mt-1">{group.description}</p>}
          <button
            onClick={() => setActiveTab('members')}
            className="text-gray-500 text-sm min-h-11 hover:text-gray-300 transition-colors"
          >
            {memberCount} {memberCount === 1 ? 'member' : 'members'}
          </button>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(isAdmin || group.statsEnabled) && (
            <Link
              to={`/groups/${groupId}/stats`}
              title="Stats"
              className="flex items-center gap-1.5 px-3 min-h-11 rounded-lg bg-gray-800 border border-gray-700 text-gray-300 hover:border-indigo-600 hover:text-white text-sm font-medium transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
              <span>Stats</span>
            </Link>
          )}
          {isAdmin && (
            <Link
              to={`/groups/${groupId}/manage`}
              title="Manage group"
              className="flex items-center gap-1.5 px-3 min-h-11 rounded-lg bg-gray-800 border border-gray-700 text-gray-300 hover:border-indigo-600 hover:text-white text-sm font-medium transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span>Manage</span>
            </Link>
          )}
          <PageToolbar showBack={false} />
        </div>
      </div>

      {/* Tab Bar */}
      <div className="relative mb-6">
        {tabCanScrollLeft && (
          <div className="absolute left-0 top-0 bottom-[1px] w-10 bg-gradient-to-r from-gray-950 to-transparent pointer-events-none z-10 flex items-center">
            <svg className="w-3.5 h-3.5 text-gray-500 ml-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </div>
        )}
        {tabCanScrollRight && (
          <div className="absolute right-0 top-0 bottom-[1px] w-10 bg-gradient-to-l from-gray-950 to-transparent pointer-events-none z-10 flex items-center justify-end">
            <svg className="w-3.5 h-3.5 text-gray-500 mr-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </div>
        )}
        <div ref={tabScrollRef} className="flex gap-1 border-b border-gray-800 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              aria-current={activeTab === tab.key ? 'page' : undefined}
              onClick={() => setActiveTab(tab.key)}
              className={`shrink-0 px-4 min-h-11 text-sm font-medium transition-colors ${
                activeTab === tab.key
                  ? 'text-indigo-400 border-b-2 border-indigo-400'
                  : 'text-gray-400 hover:text-gray-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'events' && <EventsTab groupId={groupId} isAdmin={isAdmin} />}
      {activeTab === 'channels' && <ChannelsTab groupId={groupId} isAdmin={isAdmin} />}
      {activeTab === 'polls' && <PollsTab groupId={groupId} />}
      {activeTab === 'media' && <MediaTab groupId={groupId} isAdmin={isAdmin} />}
      {activeTab === 'members' && <MembersTab groupId={groupId} isOwner={isOwner} isAdmin={isAdmin} />}
    </div>
  )
}

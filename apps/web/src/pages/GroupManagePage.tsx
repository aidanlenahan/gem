import { useEffect } from 'react'
import { useParams, useSearchParams, Link } from 'react-router-dom'
import EmptyState from '../components/EmptyState'
import PageToolbar from '../components/PageToolbar'
import Spinner from '../components/Spinner'
import { useGroup, useGroupMembers } from '../hooks/useGroups'
import { useAuthStore } from '../stores/authStore'
import MembersTab from './group/MembersTab'
import ActivityLog from './manage/ActivityLog'
import DangerSection from './manage/DangerSection'
import InfoSection from './manage/InfoSection'
import MediaSettings from './manage/MediaSettings'
import TagsSection from './manage/TagsSection'
import TemplatesSection from './manage/TemplatesSection'

const TABS = [['general', 'General'], ['members', 'Members'], ['photos', 'Photos'], ['activity', 'Activity']] as const

export default function GroupManagePage() {
  const { groupId } = useParams<{ groupId: string }>()
  const [params, setParams] = useSearchParams()
  const currentUser = useAuthStore((s) => s.user)
  const { data: groupData, isLoading: groupLoading } = useGroup(groupId!)
  const { data: membersData, isLoading: membersLoading } = useGroupMembers(groupId!)
  const group = groupData?.group
  const role = membersData?.members.find((m) => m.userId === currentUser?.id)?.role
  const isOwner = role === 'owner'
  const isAdmin = isOwner || role === 'admin'
  const tab = TABS.find(([id]) => id === params.get('tab'))?.[0] ?? 'general'

  useEffect(() => {
    if (!group?.name) return
    document.title = `Manage ${group.name} — GEM`
    return () => { document.title = 'GEM — Group Event Manager' }
  }, [group?.name])

  if (groupLoading || membersLoading) {
    return <div className="flex justify-center py-16"><Spinner className="text-indigo-400" /></div>
  }
  if (!group) return <EmptyState title="Group not found" description="This group does not exist or you don't have access." />
  if (!isAdmin) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 text-center px-4">
        <h1 className="text-2xl font-bold text-white">Only admins can manage this group</h1>
        <Link to={`/groups/${groupId}`} className="text-indigo-400 text-sm hover:text-indigo-300 py-3">← Back to group</Link>
      </div>
    )
  }

  return (
    <div className="px-4 py-6 sm:p-6 max-w-2xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-white">Manage group</h1>
          <p className="text-gray-500 text-sm truncate">{group.name}</p>
        </div>
        <PageToolbar backTo={`/groups/${groupId}`} />
      </div>

      <div className="flex border-b border-gray-800 overflow-x-auto [scrollbar-width:none]">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setParams(id === 'general' ? {} : { tab: id }, { replace: true })}
            className={`flex-1 min-h-11 px-3 text-sm font-medium border-b-2 transition-colors ${
              tab === id ? 'text-white border-indigo-500' : 'text-gray-400 border-transparent hover:text-gray-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'general' && (
        <>
          <InfoSection key={group.id} group={group} />
          <TagsSection groupId={group.id} />
          <TemplatesSection groupId={group.id} />
          {isOwner && <DangerSection group={group} />}
        </>
      )}
      {tab === 'members' && <MembersTab groupId={group.id} isOwner={isOwner} isAdmin={isAdmin} />}
      {tab === 'photos' && <MediaSettings groupId={group.id} />}
      {tab === 'activity' && <ActivityLog groupId={group.id} />}
    </div>
  )
}

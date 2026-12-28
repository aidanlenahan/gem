import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import Avatar from '../../components/Avatar'
import { Button, Section } from '../../components/form'
import { apiFetch } from '../../lib/api'

type LogEntry = {
  id: string
  action: string
  createdAt: string
  meta?: { from?: string; to?: string; tagName?: string } | null
  actor: { id: string; name: string; avatarUrl?: string | null }
  targetUser?: { id: string; name: string } | null
}

const PAGE_SIZE = 10

const LABELS: Record<string, string> = {
  member_approved: 'approved',
  member_denied: 'denied',
  member_removed: 'removed',
  member_muted: 'muted',
  member_unmuted: 'unmuted',
  role_changed: 'changed role of',
  member_joined: 'requested to join',
  group_updated: 'updated group info',
  tag_created: 'created tag',
  tag_deleted: 'deleted tag',
  invite_regenerated: 'regenerated invite code',
}

const label = (log: LogEntry) => LABELS[log.action] ?? log.action
const roleChange = (log: LogEntry) => (log.meta?.from && log.meta.to ? `${log.meta.from} → ${log.meta.to}` : '')

// A spreadsheet would run a cell that starts with one of these as a formula
const csvCell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`

function downloadCsv(logs: LogEntry[], groupId: string) {
  const rows = [
    ['Date', 'Action', 'Actor', 'Target', 'Details'],
    ...logs.map((log) => [
      new Date(log.createdAt).toLocaleString(),
      label(log),
      log.actor.name,
      log.targetUser?.name ?? '',
      roleChange(log) || (log.meta?.tagName ?? ''),
    ]),
  ]
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `activity-log-${groupId}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function ActivityLog({ groupId }: { groupId: string }) {
  const [shown, setShown] = useState(PAGE_SIZE)
  const { data, isLoading } = useQuery({
    queryKey: ['groups', groupId, 'audit-log'],
    queryFn: () => apiFetch<{ logs: LogEntry[] }>(`/groups/${groupId}/audit-log`),
  })
  const logs = data?.logs ?? []

  return (
    <Section title="Activity" body="What admins and members changed in this group.">
      {!isLoading && logs.length === 0 && <p className="text-sm text-gray-500">Nothing yet.</p>}
      <ul className="divide-y divide-gray-800">
        {logs.slice(0, shown).map((log) => (
          <li key={log.id} className="flex items-start gap-3 py-3">
            <Avatar name={log.actor.name} avatarUrl={log.actor.avatarUrl} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-gray-200 break-words">
                <span className="font-medium">{log.actor.name}</span> {label(log)}
                {log.targetUser && log.targetUser.id !== log.actor.id && <span className="font-medium"> {log.targetUser.name}</span>}
                {roleChange(log) && <span className="text-gray-400"> ({roleChange(log)})</span>}
                {log.meta?.tagName && <span className="text-gray-400"> "{log.meta.tagName}"</span>}
              </p>
              <p className="text-xs text-gray-500">{new Date(log.createdAt).toLocaleString()}</p>
            </div>
          </li>
        ))}
      </ul>
      {logs.length > 0 && (
        <div className="flex justify-between gap-2">
          {logs.length > shown
            ? <Button tone="plain" onClick={() => setShown((n) => n + PAGE_SIZE)}>Show more</Button>
            : <span />}
          <Button tone="plain" onClick={() => downloadCsv(logs, groupId)}>Export CSV</Button>
        </div>
      )}
    </Section>
  )
}

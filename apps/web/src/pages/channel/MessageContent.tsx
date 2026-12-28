import { memo } from 'react'
import { Link } from 'react-router-dom'

export type ChatMember = { userId: string; name: string; username?: string | null; avatarUrl?: string | null; status: string }
export type ChatTag = { id: string; name: string; color?: string | null }

/** Message text with @people, #tags and links picked out. */
const MessageContent = memo(function MessageContent({ content, currentUserId, members, groupTags, className }: {
  content: string
  currentUserId: string
  members: ChatMember[]
  groupTags: ChatTag[]
  className?: string
}) {
  const parts = content.split(/(@[a-zA-Z0-9_.-]+|#[a-zA-Z0-9_-]+|https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi)
  return (
    <p className={className}>
      {parts.map((part, i) => {
        if (part.startsWith('@')) {
          const handle = part.slice(1).toLowerCase()
          const member = members.find((m) => m.username?.toLowerCase() === handle)
          if (!member) return part
          const isMe = member.userId === currentUserId
          return (
            <Link
              key={i}
              to={`/u/${member.username}`}
              className={`font-medium ${isMe ? 'text-indigo-300 bg-indigo-900/30 rounded px-0.5' : 'text-indigo-400'} hover:underline`}
            >
              {part}
            </Link>
          )
        }
        if (/^#[a-zA-Z0-9_-]+$/.test(part)) {
          const tag = groupTags.find((t) => t.name.toLowerCase() === part.slice(1).toLowerCase())
          return (
            <span key={i} className="inline-flex items-center gap-1 font-medium text-emerald-400 bg-emerald-900/20 rounded px-0.5">
              {tag?.color && <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ backgroundColor: tag.color }} />}
              {part}
            </span>
          )
        }
        if (/^https?:\/\//i.test(part)) {
          return (
            <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline break-all hover:opacity-80">
              {part}
            </a>
          )
        }
        return part
      })}
    </p>
  )
})

export default MessageContent

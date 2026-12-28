// Small shared stroke icons (Heroicons outline, 24px grid) used where the UI
// previously relied on text glyphs like ✕ and 📌.
type IconProps = { className?: string }

export function XIcon({ className = 'w-4 h-4' }: IconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

export function PinIcon({ className = 'w-4 h-4' }: IconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      {/* Lucide "pin" (ISC licence) */}
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 17v5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  )
}

function PathIcon({ d, className = 'w-4 h-4' }: IconProps & { d: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  )
}

export function ReplyIcon(props: IconProps) { return <PathIcon {...props} d="M9 14L4 9l5-5M20 20v-7a4 4 0 00-4-4H4" /> }
export function SmileIcon(props: IconProps) { return <PathIcon {...props} d="M14.8 14.8a4 4 0 01-5.6 0M9 9.5h.01M15 9.5h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /> }
export function EditIcon(props: IconProps) { return <PathIcon {...props} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /> }
export function TrashIcon(props: IconProps) { return <PathIcon {...props} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /> }
export function CopyIcon(props: IconProps) { return <PathIcon {...props} d="M8 7V5a2 2 0 012-2h9a2 2 0 012 2v9a2 2 0 01-2 2h-2M5 8h9a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2v-9a2 2 0 012-2z" /> }
export function TagIcon(props: IconProps) { return <PathIcon {...props} d="M7 7h.01M3 11l10 10a4 4 0 005.657 0l4.343-4.343A4 4 0 0023 13.657L13 3.657A4 4 0 0010.343 3L6 3H3v3l.343.343z" /> }
export function PeopleIcon(props: IconProps) { return <PathIcon {...props} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /> }
export function LockIcon(props: IconProps) { return <PathIcon {...props} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /> }
export function ChevronLeftIcon(props: IconProps) { return <PathIcon {...props} d="M15 19l-7-7 7-7" /> }
export function ChevronDownIcon(props: IconProps) { return <PathIcon {...props} d="M19 9l-7 7-7-7" /> }
export function PlusIcon(props: IconProps) { return <PathIcon {...props} d="M12 5v14m-7-7h14" /> }
export function DotsIcon(props: IconProps) { return <PathIcon {...props} d="M5 12h.01M12 12h.01M19 12h.01" /> }
export function LeaveIcon(props: IconProps) { return <PathIcon {...props} d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4m7 14l5-5-5-5m5 5H9" /> }

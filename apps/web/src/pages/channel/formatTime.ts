export function formatTime(iso: string): string {
  const d = new Date(iso)
  const time = { hour: 'numeric', minute: '2-digit' } as const
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, time)
    : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...time })
}

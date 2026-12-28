/** An ISO time as the local value a date-time field expects. */
export function isoToDatetimeLocal(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function durationInMinutes(event: { dateTime: string; endsAt?: string | null }): number | undefined {
  if (!event.endsAt) return undefined
  return Math.max(1, Math.round((new Date(event.endsAt).getTime() - new Date(event.dateTime).getTime()) / 60_000))
}

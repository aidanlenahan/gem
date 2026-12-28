import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button, Section, TextField } from '../../components/form'
import { XIcon } from '../../components/icons'
import { useToast } from '../../hooks/useToast'
import { formatDuration, MAX_PRESETS_COUNT, useDurationPresetsStore } from '../../stores/durationPresetsStore'

export default function DurationsSection() {
  const toast = useToast()
  const { presets, addPreset, removePreset } = useDurationPresetsStore()
  const [hours, setHours] = useState('0')
  const [minutes, setMinutes] = useState('30')

  const add = (e: FormEvent) => {
    e.preventDefault()
    const total = Number(hours) * 60 + Number(minutes)
    if (total < 1) return toast.error('The duration must be at least 1 minute')
    if (presets.includes(total)) return toast.error('That duration is already there')
    addPreset(total)
  }

  return (
    <Section title="Event durations" body={`Quick choices when you create an event. Up to ${MAX_PRESETS_COUNT}.`}>
      <ul className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <li key={preset} className="flex items-center rounded-full bg-gray-800 pl-4 text-sm text-gray-200">
            {formatDuration(preset)}
            <button type="button" aria-label={`Remove ${formatDuration(preset)}`} onClick={() => removePreset(preset)} className="h-11 w-11 flex items-center justify-center text-gray-400 hover:text-red-400">
              <XIcon />
            </button>
          </li>
        ))}
      </ul>
      {presets.length < MAX_PRESETS_COUNT && (
        <form onSubmit={add} className="flex items-end gap-2">
          <TextField label="Hours" type="number" inputMode="numeric" min={0} max={23} value={hours} onChange={(e) => setHours(e.target.value)} />
          <TextField label="Minutes" type="number" inputMode="numeric" min={0} max={59} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      )}
    </Section>
  )
}

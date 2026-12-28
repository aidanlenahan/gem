interface SwitchProps {
  checked: boolean
  label: string
  disabled?: boolean
  onChange: () => void
}

/** The button is finger-sized; the switch drawn inside it isn't. */
export default function Switch({ checked, label, disabled, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="h-11 w-11 inline-flex items-center justify-center disabled:opacity-50"
    >
      <span className={`w-10 h-6 rounded-full relative transition-colors ${checked ? 'bg-indigo-600' : 'bg-gray-700'}`}>
        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  )
}

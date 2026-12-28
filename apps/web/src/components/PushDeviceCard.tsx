import { useState } from 'react'
import { usePushDevice } from '../hooks/usePushDevice'
import { usePwaInstall } from '../hooks/usePwaInstall'
import Dialog, { DialogButton } from './Dialog'
import IosInstallSheet from './IosInstallSheet'

const STEPS = {
  ios: ['Open the Settings app.', 'Tap Notifications, then GEM.', 'Turn on Allow Notifications.', 'Come back here.'],
  android: ["Hold GEM's icon and tap App info.", 'Tap Notifications.', 'Turn them on, then come back here.'],
  website: ["Click the icon at the left of your browser's address bar.", 'Set Notifications to Allow.', 'Reload the page.'],
}

/** Turns notifications on or off for this phone or computer. */
export default function PushDeviceCard() {
  const { status, busy, turnOn, turnOff } = usePushDevice()
  const { isPwa, isIOS, isAndroid } = usePwaInstall()
  const [open, setOpen] = useState<'install' | 'blocked' | null>(null)
  const needsInstall = isIOS && !isPwa
  const steps = STEPS[isIOS ? 'ios' : isAndroid && isPwa ? 'android' : 'website']

  const text = needsInstall
    ? 'On iPhone, notifications work once GEM is on your Home Screen.'
    : {
        checking: 'Checking…',
        unsupported: "This browser can't show notifications.",
        blocked: 'Notifications are blocked for GEM on this device.',
        off: "You won't be notified on this device while GEM is closed.",
        on: 'On. This device is notified even while GEM is closed.',
      }[status]

  return (
    <section className="bg-gray-900 border border-gray-800 rounded-2xl p-4 mb-6">
      <h2 className="text-sm font-semibold text-gray-300">Notifications on this device</h2>
      <div className="flex flex-wrap items-center justify-between gap-3 mt-1">
        <p role="status" className="text-sm text-gray-400 min-w-0 flex-1 basis-48">{text}</p>
        {needsInstall ? (
          <DialogButton onClick={() => setOpen('install')}>Show me how</DialogButton>
        ) : status === 'off' ? (
          <DialogButton onClick={() => void turnOn()} disabled={busy}>{busy ? 'Turning on…' : 'Turn on'}</DialogButton>
        ) : status === 'on' ? (
          <DialogButton tone="quiet" onClick={() => void turnOff()} disabled={busy}>Turn off</DialogButton>
        ) : status === 'blocked' ? (
          <DialogButton onClick={() => setOpen('blocked')}>How to allow</DialogButton>
        ) : null}
      </div>

      {open === 'install' && <IosInstallSheet onClose={() => setOpen(null)} />}
      {open === 'blocked' && (
        <Dialog label="Allow notifications" onClose={() => setOpen(null)}>
          <h2 className="text-lg font-bold text-white">Allow notifications</h2>
          <ol className="list-decimal pl-5 space-y-2 text-sm text-gray-300">
            {steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <DialogButton className="w-full" onClick={() => setOpen(null)}>Got it</DialogButton>
        </Dialog>
      )}
    </section>
  )
}

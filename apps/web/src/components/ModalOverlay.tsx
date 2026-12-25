import { useEffect, useState } from 'react'
import type { HTMLAttributes } from 'react'

/**
 * Full-screen modal backdrop that stays inside the visible part of the screen.
 * iOS doesn't resize the page when the soft keyboard opens, so a plain
 * `fixed inset-0` backdrop would leave the modal behind the keyboard.
 */
export default function ModalOverlay({ style, ...props }: HTMLAttributes<HTMLDivElement>) {
  const [viewport, setViewport] = useState<{ top: number; height: number } | null>(null)

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const update = () => setViewport({ top: vv.offsetTop, height: vv.height })
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    update()
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
    }
  }, [])

  return <div {...props} style={viewport ? { ...style, ...viewport } : style} />
}

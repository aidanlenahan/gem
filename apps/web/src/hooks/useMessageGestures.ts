import { useRef } from 'react'
import type { TouchEvent } from 'react'

const HOLD_MS = 400
const SLOP_PX = 10
const REPLY_AT_PX = 60
const MAX_DRAG_PX = 90

interface Options {
  onReply: () => void
  onHold: () => void
  disabled?: boolean
}

/**
 * Touch gestures for a chat bubble: swipe right to reply, press and hold for the menu.
 * The bubble follows the finger by setting its style directly, so nothing re-renders.
 */
export function useMessageGestures({ onReply, onHold, disabled }: Options) {
  const gesture = useRef<{
    x: number
    y: number
    dx: number
    kind: 'waiting' | 'swipe' | 'held' | 'ignored'
    timer: ReturnType<typeof setTimeout>
  } | null>(null)

  const drag = (el: HTMLElement, dx: number, animate: boolean) => {
    el.style.transition = animate ? 'transform 0.2s ease-out' : 'none'
    el.style.transform = dx ? `translateX(${dx}px)` : ''
    // Reveals the reply arrow as the bubble moves away from it
    el.parentElement?.style.setProperty('--reply', String(Math.min(dx / REPLY_AT_PX, 1)))
  }

  const finish = (e: TouchEvent<HTMLElement>, cancelled: boolean) => {
    const g = gesture.current
    gesture.current = null
    if (!g) return
    clearTimeout(g.timer)
    if (g.kind === 'held' && e.cancelable) e.preventDefault() // lifting the finger isn't a tap
    if (g.kind !== 'swipe') return
    drag(e.currentTarget, 0, true)
    if (!cancelled && g.dx >= REPLY_AT_PX) onReply()
  }

  return {
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      if (gesture.current) clearTimeout(gesture.current.timer)
      gesture.current = null
      if (disabled || e.touches.length > 1) return
      gesture.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        dx: 0,
        kind: 'waiting',
        timer: setTimeout(() => {
          if (gesture.current?.kind !== 'waiting') return
          gesture.current.kind = 'held'
          onHold()
        }, HOLD_MS),
      }
    },
    onTouchMove: (e: TouchEvent<HTMLElement>) => {
      const g = gesture.current
      if (!g) return
      const dx = e.touches[0].clientX - g.x
      const dy = Math.abs(e.touches[0].clientY - g.y)
      if (g.kind === 'waiting' && (Math.abs(dx) > SLOP_PX || dy > SLOP_PX)) {
        clearTimeout(g.timer)
        g.kind = dx > dy ? 'swipe' : 'ignored'
      }
      if (g.kind !== 'swipe') return
      g.dx = Math.max(0, Math.min(dx - SLOP_PX, MAX_DRAG_PX))
      drag(e.currentTarget, g.dx, false)
    },
    onTouchEnd: (e: TouchEvent<HTMLElement>) => finish(e, false),
    onTouchCancel: (e: TouchEvent<HTMLElement>) => finish(e, true),
  }
}

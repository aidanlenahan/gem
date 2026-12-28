import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/**
 * Calls onOutside when something outside the element is pressed. Uses pointerdown
 * because iOS doesn't send mouse events for taps on empty space.
 */
export function useOutsidePointerDown(ref: RefObject<HTMLElement | null>, onOutside: () => void, enabled = true) {
  const callback = useRef(onOutside)
  useEffect(() => { callback.current = onOutside }, [onOutside])

  useEffect(() => {
    if (!enabled) return
    const handler = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) callback.current()
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [ref, enabled])
}

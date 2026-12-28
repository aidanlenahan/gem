import { useState, useEffect } from 'react'

/**
 * Detects whether the software keyboard is visible by comparing the visual
 * viewport height against the window inner height.  A gap >150px means the
 * keyboard is taking up space.  Falls back to `false` on browsers that don't
 * support visualViewport.
 */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    // Store the full-screen height at mount. With interactive-widget=resizes-content,
    // window.innerHeight shrinks along with vv.height when the keyboard appears, so
    // comparing those two is always ~0. Comparing against the mount-time height reliably
    // detects any reduction caused by the software keyboard.
    const fullHeight = vv.height
    const handle = () => setVisible(fullHeight - vv.height > 150)
    vv.addEventListener('resize', handle)
    return () => vv.removeEventListener('resize', handle)
  }, [])

  return visible
}

/**
 * iOS lets you drag the whole page up while the keyboard is open, which shows a
 * blank gap underneath. This blocks upward drags that start outside a scrollable
 * area. Downward drags stay allowed so the page can always be pulled back.
 */
export function useNoStrayPanning() {
  useEffect(() => {
    let startY = 0
    let inScroller = false
    const onStart = (e: TouchEvent) => {
      startY = e.touches[0].clientY
      inScroller = false
      for (let el = e.target as Element | null; el && el !== document.documentElement; el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
          inScroller = true
          return
        }
      }
    }
    const onMove = (e: TouchEvent) => {
      if (!inScroller && e.cancelable && e.touches[0].clientY <= startY) e.preventDefault()
    }
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
    }
  }, [])
}

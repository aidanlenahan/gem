import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

/** Suggests addresses while typing, when a Google Maps key is set up. */
export function usePlaceAutocomplete(input: RefObject<HTMLInputElement | null>, onPick: (address: string) => void) {
  const callback = useRef(onPick)
  useEffect(() => { callback.current = onPick }, [onPick])

  useEffect(() => {
    const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined
    if (!apiKey) return

    const attach = () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const places = (window as any).google?.maps?.places
      if (!input.current || !places) return false
      const autocomplete = new places.Autocomplete(input.current, { types: ['establishment', 'geocode'] })
      autocomplete.addListener('place_changed', () => {
        const place = autocomplete.getPlace()
        callback.current(place.formatted_address || place.name || '')
      })
      return true
    }
    if (attach()) return

    window.addEventListener('gmaps:ready', attach, { once: true })
    if (!document.querySelector('script[data-gmaps]')) {
      const script = document.createElement('script')
      script.dataset.gmaps = '1'
      script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places`
      script.async = true
      script.onload = () => window.dispatchEvent(new Event('gmaps:ready'))
      document.head.appendChild(script)
    }
    return () => window.removeEventListener('gmaps:ready', attach)
  }, [input])
}

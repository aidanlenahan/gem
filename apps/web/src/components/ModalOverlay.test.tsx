// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ModalOverlay from './ModalOverlay'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ModalOverlay', () => {
  it('shrinks to the visible area when the keyboard opens', () => {
    const vv = Object.assign(new EventTarget(), { offsetTop: 0, height: 800 })
    vi.stubGlobal('visualViewport', vv)
    render(<ModalOverlay data-testid="overlay" />)
    expect(screen.getByTestId('overlay').style.height).toBe('800px')

    vv.height = 450
    vv.offsetTop = 60
    act(() => { vv.dispatchEvent(new Event('resize')) })
    expect(screen.getByTestId('overlay').style.height).toBe('450px')
    expect(screen.getByTestId('overlay').style.top).toBe('60px')
  })

  it('renders without visualViewport support', () => {
    vi.stubGlobal('visualViewport', undefined)
    render(<ModalOverlay data-testid="overlay" />)
    expect(screen.getByTestId('overlay').style.height).toBe('')
  })
})

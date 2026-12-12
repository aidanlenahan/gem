// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('../lib/api', () => ({ apiFetch: vi.fn(() => new Promise(() => {})), ApiError: class extends Error {} }))

const { useAuthStore } = await import('../stores/authStore')
const { default: RootRedirect } = await import('./RootRedirect')

function renderAt() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/home" element={<p>landing</p>} />
        <Route path="/groups" element={<p>groups</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('RootRedirect', () => {
  beforeEach(() => useAuthStore.setState({ user: null, hydrated: false }))
  afterEach(cleanup)

  it('sends a new visitor to the landing page without waiting for the session check', () => {
    renderAt()
    expect(screen.getByText('landing')).toBeTruthy()
  })

  it('sends a remembered user to their groups', () => {
    useAuthStore.setState({ user: { id: 'u1', email: 'a@b.c', name: 'A' } as never, hydrated: true })
    renderAt()
    expect(screen.getByText('groups')).toBeTruthy()
  })
})

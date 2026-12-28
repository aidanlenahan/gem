// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import Dialog from './Dialog'

function Example({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Dialog label="Example" onClose={() => { onClose(); setOpen(false) }}>
          <button>First</button>
          <button>Last</button>
        </Dialog>
      )}
    </>
  )
}

it('keeps focus inside, closes with Escape and gives focus back', () => {
  const onClose = vi.fn()
  render(<Example onClose={onClose} />)
  const opener = screen.getByText('Open')
  opener.focus()
  fireEvent.click(opener)

  const dialog = screen.getByRole('dialog', { name: 'Example' })
  expect(dialog.contains(document.activeElement)).toBe(true)

  screen.getByText('Last').focus()
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
  expect(document.activeElement).toBe(screen.getByText('First'))

  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(opener)
})

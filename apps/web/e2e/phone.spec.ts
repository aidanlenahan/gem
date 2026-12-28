import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// Runs without an API: every request gets a canned answer.

const me = { id: 'u1', email: 'me@example.com', name: 'Mia', username: 'mia', theme: 'dark' }
const member = { role: 'owner', status: 'active', joinedAt: '2026-01-01T00:00:00Z' }
const group = { id: 'g1', name: 'Hiking', description: '', isPrivate: false, statsEnabled: false, role: 'owner', membershipStatus: 'active', memberCount: 2 }

const answers: [RegExp, unknown][] = [
  [/\/users\/me$/, { user: me }],
  [/\/users\/muted$/, { mutedUsers: [] }],
  [/\/groups$/, { groups: [group] }],
  [/\/groups\/g1$/, { group }],
  [/\/groups\/g1\/members$/, { members: [{ ...member, userId: 'u1', name: 'Mia', username: 'mia' }, { ...member, role: 'member', userId: 'u2', name: 'Ola', username: 'ola' }] }],
  [/\/groups\/g1\/tags$/, { tags: [{ id: 't1', name: 'Trails', color: '#22aa66' }] }],
  [/\/groups\/g1\/event-templates$/, { templates: [] }],
  [/\/notifications\/inbox/, { notifications: [], unreadCount: 0 }],
  [/\/events$/, { events: [] }],
  [/\/polls$/, { polls: [] }],
  [/\/channels$/, { channels: [] }],
]

async function signIn(page: Page) {
  await page.addInitScript((user) => {
    localStorage.setItem('gem-auth', JSON.stringify({ state: { user }, version: 0 }))
  }, me)
  await page.route((url) => url.port !== '4173' || url.pathname.startsWith('/api/'), async (route) => {
    const path = new URL(route.request().url()).pathname
    const answer = answers.find(([pattern]) => pattern.test(path))?.[1]
    const origin = route.request().headers().origin ?? '*'
    await route.fulfill({
      status: answer ? 200 : 404,
      json: answer ?? { error: 'Not found', code: 'NOT_FOUND' },
      headers: { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*' },
    })
  })
}

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Phones only')
  await signIn(page)
})

for (const path of ['/groups', '/groups/g1', '/groups/g1/manage', '/groups/g1/manage?tab=members', '/groups/g1/events/new', '/settings', '/notifications']) {
  test(`${path} fits a phone`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator('main h1').first()).toBeVisible()

    const problems = await page.evaluate(() => {
      const found: string[] = []
      if (document.documentElement.scrollWidth > innerWidth) found.push('the page scrolls sideways')
      for (const el of document.querySelectorAll<HTMLElement>('main input, main textarea, main select')) {
        const visible = el.getBoundingClientRect().width > 0
        const noKeyboard = ['checkbox', 'radio', 'range', 'color', 'file'].includes((el as HTMLInputElement).type)
        // iPhones zoom in on fields with smaller text
        if (visible && !noKeyboard && parseFloat(getComputedStyle(el).fontSize) < 16) found.push(`small text in ${el.outerHTML.slice(0, 80)}`)
      }
      for (const el of document.querySelectorAll<HTMLElement>('main button')) {
        const { width, height } = el.getBoundingClientRect()
        if (width > 0 && height < 40) found.push(`${Math.round(height)}px tall button: ${el.ariaLabel ?? el.textContent}`)
      }
      return found
    })
    expect(problems).toEqual([])
  })
}

test('member actions open in a sheet', async ({ page }) => {
  await page.goto('/groups/g1/manage?tab=members')
  await page.getByRole('button', { name: 'Actions for Ola' }).click()
  const sheet = page.getByRole('dialog', { name: 'Actions for Ola' })
  await expect(sheet.getByRole('button', { name: 'Promote to admin' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

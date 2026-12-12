import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

async function openHikingClub(page: Page) {
  await page.getByRole('main').getByRole('link', { name: /Weekend Hiking Club/ }).click()
  await expect(page.getByRole('heading', { name: 'Weekend Hiking Club' })).toBeVisible()
  return new URL(page.url()).pathname.match(/\/groups\/[^/]+/)![0]
}

const suffix = () => Math.random().toString(36).slice(2, 8)

test('RSVP control shows and changes your answer', async ({ demoPage: page }) => {
  await openHikingClub(page)
  await page.getByText('Sunset Peak Trail Run').first().click()
  await expect(page.getByRole('heading', { name: 'Sunset Peak Trail Run' })).toBeVisible()

  const answers = page.getByRole('radiogroup', { name: 'Are you going?' })
  await answers.getByRole('radio', { name: 'Maybe' }).click()
  await expect(answers.getByRole('radio', { name: 'Maybe' })).toHaveAttribute('aria-checked', 'true')
  await expect(answers.getByRole('radio', { name: 'Going' })).toHaveAttribute('aria-checked', 'false')

  // Survives a reload, so it came from the server rather than local state.
  await page.reload()
  await expect(page.getByRole('radiogroup', { name: 'Are you going?' }).getByRole('radio', { name: 'Maybe' }))
    .toHaveAttribute('aria-checked', 'true')
})

test('create an event', async ({ demoPage: page }) => {
  const group = await openHikingClub(page)
  await page.goto(`${page.url().split('/groups')[0]}${group}/events/new`)
  const title = `Smoke event ${suffix()}`
  await page.getByLabel('Title *').fill(title)
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10)
  await page.getByLabel('Start date', { exact: true }).fill(tomorrow)
  await page.getByLabel('Start hour').selectOption('18')
  await page.getByRole('button', { name: 'Create Event' }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
})

test('post a message in a channel', async ({ demoPage: page }) => {
  await openHikingClub(page)
  await page.getByRole('button', { name: 'Channels' }).click()
  await page.getByRole('link', { name: /# general/ }).click()
  const box = page.getByPlaceholder('Message #general')
  await expect(box).toBeVisible()
  const text = `Smoke message ${suffix()}`
  await box.fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText(text)).toBeVisible()
})

test('create a poll', async ({ demoPage: page }) => {
  const group = await openHikingClub(page)
  await page.goto(`${page.url().split('/groups')[0]}${group}/polls/new`)
  const question = `Smoke poll ${suffix()}?`
  await page.getByLabel(/Question/).fill(question)
  await page.getByLabel('Option 1 title').fill('Saturday')
  await page.getByRole('button', { name: /Add option/ }).click()
  await page.getByLabel('Option 2 title').fill('Sunday')
  await page.getByRole('button', { name: 'Create Poll' }).click()
  await expect(page.getByText(question)).toBeVisible()
})

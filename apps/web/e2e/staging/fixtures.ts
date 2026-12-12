import { test as base, expect, type Page } from '@playwright/test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Staging smoke tests. The browser loads the exact files deploy-dev.sh built
// (apps/web/dist-dev) under the real https://gem-dev.alenahan.net origin, and
// talks to the real staging API and database. Files are served locally
// because the website sits behind Cloudflare Access; the API does not.
export const SITE = 'https://gem-dev.alenahan.net'
export const API = 'https://api-gem-dev.alenahan.net'
const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist-dev')

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
}

async function serveBuild(page: Page) {
  if (!existsSync(join(DIST, 'index.html'))) throw new Error(`No staging build at ${DIST}; run scripts/deploy-dev.sh first`)
  await page.route(`${SITE}/**`, (route) => {
    let file = join(DIST, decodeURIComponent(new URL(route.request().url()).pathname))
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html')
    return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } })
  })
}

/** A page signed in to a fresh 5-minute demo account (its own groups and data). */
export const test = base.extend<{ demoPage: Page }>({
  demoPage: async ({ page }, provide) => {
    await serveBuild(page)
    await page.goto(`${SITE}/demo`)
    await page.getByRole('button', { name: /start 5-minute demo/i }).click()
    await page.waitForURL(/\/groups/)
    await expect(page.getByText('Weekend Hiking Club').first()).toBeVisible()
    await provide(page)
    // Free the demo slot (staging allows 5 at once) and delete its data.
    await page.request.post(`${API}/demo/end`, { data: {} }).catch(() => undefined)
  },
})

export { expect }

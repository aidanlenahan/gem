// Accessibility and error sweep of every GEM page, on a phone and a desktop.
// Loads the staging build (apps/web/dist-dev) under the gem-dev origin against
// the staging API, signs in with a 5-minute demo account (and ends it), and per
// page reports console errors, failed API calls, sideways overflow, tap targets
// under 44px, images without alt text, unnamed controls and the h1 count.
// Screenshots go to $SWEEP_OUT (default /tmp/gem-page-sweep).
//
//   node scripts/audit/page-sweep.mjs            # after scripts/deploy-dev.sh
//
// Signed-out pages always log a 401 from the session check; ignore those.
import { chromium, devices } from 'playwright';
import { existsSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const SITE = 'https://gem-dev.alenahan.net', API = 'https://api-gem-dev.alenahan.net', DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../apps/web/dist-dev');
const OUT = process.env.SWEEP_OUT || '/tmp/gem-page-sweep'; mkdirSync(OUT, { recursive: true });
const T = { '.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.webmanifest':'application/manifest+json','.json':'application/json' };
const PUBLIC = ['/', '/help', '/contact', '/updates', '/about', '/demo', '/privacy', '/terms', '/login', '/register', '/forgot-password', '/does-not-exist'];
const results = [];
async function audit(page, label, path) {
  const issues = [];
  const onConsole = m => { if (m.type() === 'error') issues.push('console: ' + m.text().slice(0, 140)); };
  const onPageErr = e => issues.push('pageerror: ' + String(e.message).slice(0, 140));
  const onResp = r => { const u = r.url(); if (u.startsWith(API) && r.status() >= 400) issues.push(`api ${r.status()} ${r.request().method()} ${u.replace(API, '')}`); };
  page.on('console', onConsole); page.on('pageerror', onPageErr); page.on('response', onResp);
  try { await page.goto(SITE + path, { waitUntil: 'networkidle', timeout: 30000 }); } catch (e) { issues.push('nav: ' + e.message.split('\n')[0]); }
  await page.waitForTimeout(800);
  const dom = await page.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) {
      const wide = [...document.querySelectorAll('body *')].filter(el => { const r = el.getBoundingClientRect(); return r.right > vw + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed'; })
        .filter(el => !el.closest('[aria-label="Sidebar navigation"]')).slice(0, 2).map(el => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 3).join('.')}`);
      if (wide.length) out.push(`overflow ${document.documentElement.scrollWidth}>${vw}: ${wide.join(', ')}`);
    }
    const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.right > 0 && r.left < vw && !el.closest('[aria-label="Sidebar navigation"]'); };
    const small = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, [role=button], [role=radio], [role=tab]')].filter(vis)
      .filter(el => { const r = el.getBoundingClientRect(); return (r.height < 44 && r.width < 44) || r.height < 32; })
      .filter(el => !(el.tagName === 'A' && getComputedStyle(el).display === 'inline'));
    if (small.length) out.push(`small targets(${small.length}): ` + small.slice(0, 4).map(el => `${el.tagName.toLowerCase()}"${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 18)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`).join(', '));
    const noalt = [...document.images].filter(vis).filter(i => !i.hasAttribute('alt'));
    if (noalt.length) out.push(`img no alt(${noalt.length}): ${noalt[0].src.slice(-40)}`);
    const unnamed = [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')].filter(vis).filter(el => {
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim() || (el.labels && el.labels.length) || el.getAttribute('aria-labelledby') || (el.querySelector('img[alt]:not([alt=""])'));
      return !name && !(el.tagName === 'INPUT' && ['submit','button'].includes(el.type) && el.value);
    });
    if (unnamed.length) out.push(`unnamed controls(${unnamed.length}): ` + unnamed.slice(0, 3).map(el => `${el.tagName.toLowerCase()}[${el.getAttribute('type') || ''}] ph="${el.getAttribute('placeholder') || ''}"`).join(', '));
    const h1 = document.querySelectorAll('h1').length; if (h1 !== 1) out.push(`h1 count ${h1}`);
    if (!document.title) out.push('no <title>');
    return out;
  });
  issues.push(...dom);
  const file = `${label}${path.replace(/[^a-z0-9]+/gi, '_') || '_root'}.png`;
  await page.screenshot({ path: join(OUT, file), fullPage: true }).catch(() => {});
  page.off('console', onConsole); page.off('pageerror', onPageErr); page.off('response', onResp);
  results.push({ label, path, issues: [...new Set(issues)] });
}
const browser = await chromium.launch();
for (const [label, dev] of [['mobile', devices['Pixel 7']], ['desktop', { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } }]]) {
  const ctx = await browser.newContext({ ...dev, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.route(`${SITE}/**`, route => {
    let f = join(DIST, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!f.startsWith(DIST) || !existsSync(f) || statSync(f).isDirectory()) f = join(DIST, 'index.html');
    return route.fulfill({ status: 200, body: readFileSync(f), headers: { 'content-type': T[extname(f)] ?? 'application/octet-stream' } });
  });
  for (const p of PUBLIC) await audit(page, label, p);
  await page.goto(SITE + '/demo'); await page.getByRole('button', { name: /start 5-minute demo/i }).click(); await page.waitForURL(/\/groups/, { timeout: 30000 });
  const groupHref = await page.getByRole('main').getByRole('link', { name: /Weekend Hiking Club/ }).getAttribute('href');
  await page.goto(SITE + groupHref, { waitUntil: 'networkidle' });
  const eventHref = await page.locator('a[href^="/events/"]').first().getAttribute('href').catch(() => null);
  const g = groupHref;
  const chans = await page.request.get(`${API}/groups${g.replace('/groups', '')}/channels`).then(r => r.json()).catch(() => ({}));
  const chId = (chans.channels || [])[0]?.id;
  const me = await page.request.get(`${API}/auth/me`).then(r => r.json()).catch(() => ({}));
  const priv = ['/groups', g, `${g}/manage`, `${g}/stats`, `${g}/gallery`, `${g}/events/new`, `${g}/polls/new`, eventHref, chId && `${g}/channels/${chId}`, '/settings', '/notifications', '/settings/notifications', '/profile', me?.user?.username && `/u/${me.user.username}`].filter(Boolean);
  for (const p of priv) await audit(page, label, p);
  await page.request.post(`${API}/demo/end`, { data: {} }).catch(() => {});
  await ctx.close();
}
await browser.close();
for (const r of results) if (r.issues.length) console.log(`[${r.label}] ${r.path}\n  - ` + r.issues.join('\n  - '));
console.log(`\n${results.length} page views, ${results.filter(r => r.issues.length).length} with findings`);

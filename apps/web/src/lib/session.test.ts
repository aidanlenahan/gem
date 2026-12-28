// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from './api'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('session renewal', () => {
  const expired = vi.fn()
  beforeEach(() => window.addEventListener('auth:expired', expired))
  afterEach(() => {
    window.removeEventListener('auth:expired', expired)
    expired.mockReset()
    vi.unstubAllGlobals()
  })

  function stubServer(refresh: () => Promise<Response>, code = 'UNAUTHORIZED') {
    let renewed = false
    const refreshes = vi.fn(async () => {
      const res = await refresh()
      renewed = res.ok
      return res
    })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) return refreshes()
      return renewed ? json(200, { ok: true }) : json(401, { code, error: 'No' })
    }))
    return refreshes
  }

  it('renews once when many requests fail together', async () => {
    const refreshes = stubServer(async () => json(200, {}))
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => apiFetch(`/thing/${i}`)))
    expect(results).toHaveLength(10)
    expect(refreshes).toHaveBeenCalledTimes(1)
    expect(expired).not.toHaveBeenCalled()
  })

  it('says the session ended only when the server refuses to renew it', async () => {
    stubServer(async () => json(401, {}))
    await expect(apiFetch('/thing')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('stays signed in when the connection drops while renewing', async () => {
    stubServer(async () => { throw new TypeError('Failed to fetch') })
    await expect(apiFetch('/thing')).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    expect(expired).not.toHaveBeenCalled()
  })

  it("doesn't treat a wrong password as an expired session", async () => {
    const refreshes = stubServer(async () => json(200, {}), 'INVALID_CREDENTIALS')
    await expect(apiFetch('/auth/login')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
    expect(refreshes).not.toHaveBeenCalled()
  })
})

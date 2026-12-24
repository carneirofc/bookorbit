import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { clearPrivateCaches, PRIVATE_CACHE_NAMES } from '../private-caches'

describe('clearPrivateCaches', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('deletes every private cache, even when one deletion fails', async () => {
    const remove = vi.fn<(name: string) => Promise<boolean>>().mockRejectedValueOnce(new Error('denied')).mockResolvedValue(true)
    vi.stubGlobal('caches', { delete: remove })
    await expect(clearPrivateCaches()).resolves.toBeUndefined()
    expect(remove.mock.calls.map(([name]) => name)).toEqual([...PRIVATE_CACHE_NAMES])
  })

  it('does nothing where the browser has no cache storage, such as plain HTTP', async () => {
    vi.stubGlobal('caches', undefined)
    await expect(clearPrivateCaches()).resolves.toBeUndefined()
  })

  it('has nothing new to delete, because the service worker answers no API request from a cache', () => {
    const config = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf8')
    const patterns = [...config.matchAll(/urlPattern: (\/.+\/),\n/g)].map((match) => match[1]!)
    expect(patterns.length).toBeGreaterThan(0)
    expect(patterns.filter((pattern) => pattern.includes('api'))).toEqual([])
    for (const name of PRIVATE_CACHE_NAMES) expect(config).not.toContain(name)
  })
})

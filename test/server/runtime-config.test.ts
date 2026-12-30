import { afterEach, describe, expect, it, vi } from 'vitest'
import { project } from '../../config/project'

async function loadConfigWithEnv(apiUrl: string | undefined) {
  vi.resetModules()
  vi.stubGlobal('defineNuxtConfig', <T>(config: T) => config)

  if (apiUrl === undefined) {
    delete process.env.NUXT_PUBLIC_API_URL
  } else {
    process.env.NUXT_PUBLIC_API_URL = apiUrl
  }

  const mod = await import('../../nuxt.config')
  return mod.default
}

describe('Nuxt runtime config and API resource hints', () => {
  const originalApiUrl = process.env.NUXT_PUBLIC_API_URL

  afterEach(() => {
    vi.unstubAllGlobals()

    if (originalApiUrl === undefined) {
      delete process.env.NUXT_PUBLIC_API_URL
    } else {
      process.env.NUXT_PUBLIC_API_URL = originalApiUrl
    }
  })

  it('defaults runtimeConfig.public.apiUrl to the production API origin and keeps sentryDsn empty', async () => {
    const config = await loadConfigWithEnv(undefined)

    expect(config.runtimeConfig?.public?.apiUrl).toBe(project.urls.api.origin)
    expect(config.runtimeConfig?.public?.apiUrl).toBe('https://api.r34.app')
    expect(config.runtimeConfig?.public?.sentryDsn).toBe('')
    expect(config.$test?.runtimeConfig?.public?.apiUrl).toBe('')
    expect(config.app?.head?.link).toEqual(
      expect.arrayContaining([
        { rel: 'preconnect', href: project.urls.api.origin },
        { rel: 'dns-prefetch', href: project.urls.api.origin }
      ])
    )
  })

  it('emits preconnect and dns-prefetch hints for a custom public API origin', async () => {
    const config = await loadConfigWithEnv('https://staging-api.r34.test/v1')

    expect(config.app?.head?.link).toEqual(
      expect.arrayContaining([
        { rel: 'preconnect', href: 'https://staging-api.r34.test' },
        { rel: 'dns-prefetch', href: 'https://staging-api.r34.test' }
      ])
    )
  })

  it.each(['', 'http://localhost:8081', 'http://127.0.0.1:8081', 'http://[::1]:8081'])(
    'omits API resource hints for local or empty NUXT_PUBLIC_API_URL (%j)',
    async (apiUrl) => {
      const config = await loadConfigWithEnv(apiUrl)
      const hintRels = (config.app?.head?.link ?? [])
        .map((link) => (typeof link === 'object' && link !== null && 'rel' in link ? link.rel : null))
        .filter((rel) => rel === 'preconnect' || rel === 'dns-prefetch')

      expect(hintRels).toEqual([])
    }
  )
})

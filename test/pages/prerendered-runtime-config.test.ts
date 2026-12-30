import { describe, expect, it } from 'vitest'
import { $fetch, setup, url } from '@nuxt/test-utils'
import { mockPostsPage0 } from './posts.mock-data'
import { collectConsoleProblems, defaultSetupConfig, pushRoute, useTrackedPageFactory } from '../helper'

const buildApiUrl = 'https://api.r34.test'
const buildSentryDsn = 'https://key@sentry.invalid/1'
const runtimeApiUrl = 'https://runtime-api.r34.test'
const runtimeSentryDsn = 'https://runtime@sentry.invalid/2'

process.env.NUXT_PUBLIC_API_URL = buildApiUrl
process.env.NUXT_PUBLIC_SENTRY_DSN = buildSentryDsn

function extractSerializedRuntimeConfig(html: string) {
  const match = html.match(/window\.__NUXT__\.config=(\{[\s\S]*?\})<\/script>/)
  return match?.[1] ?? ''
}

describe('Prerendered runtime config', async () => {
  await setup({
    ...defaultSetupConfig,
    env: {
      NUXT_PUBLIC_API_URL: runtimeApiUrl,
      NUXT_PUBLIC_SENTRY_DSN: runtimeSentryDsn
    }
  })

  const createTrackedPage = useTrackedPageFactory()

  it.each(['/premium', '/premium/sign-in', '/legal', '/other-sites', '/es/premium/sign-in'])(
    'bakes non-empty apiUrl, build-time sentryDsn, and API resource hints into prerendered HTML: %s',
    async (path) => {
      const html = await $fetch<string>(path)
      const publicConfig = extractSerializedRuntimeConfig(html)

      expect(publicConfig).toContain(`apiUrl:"${buildApiUrl}"`)
      expect(publicConfig).not.toContain('apiUrl:""')
      expect(publicConfig).toContain(`sentryDsn:"${buildSentryDsn}"`)
      expect(html).toContain(`<link rel="preconnect" href="${buildApiUrl}">`)
      expect(html).toContain(`<link rel="dns-prefetch" href="${buildApiUrl}">`)
    }
  )

  it('keeps runtime NUXT_PUBLIC_API_URL and NUXT_PUBLIC_SENTRY_DSN overrides working on SSR routes', async () => {
    const html = await $fetch<string>('/')
    const publicConfig = extractSerializedRuntimeConfig(html)

    expect(publicConfig).toContain(`apiUrl:"${runtimeApiUrl}"`)
    expect(publicConfig).toContain(`sentryDsn:"${runtimeSentryDsn}"`)
  })

  it('targets the configured apiUrl after client-side navigation from a prerendered page to posts', async () => {
    const page = await createTrackedPage()
    const problems = collectConsoleProblems(page)
    const booruRequests: string[] = []

    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/booru/')) {
        booruRequests.push(request.url())
      }
    })

    await page.route(`${buildApiUrl}/booru/**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(mockPostsPage0)
      })
    })

    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })
    const appOrigin = new URL(page.url()).origin

    await pushRoute(page, '/posts/safebooru.org')
    await page.getByTestId(`safebooru.org-${mockPostsPage0.data[0].id}`).first().waitFor({ state: 'visible' })

    expect(
      booruRequests.some((reqUrl) => reqUrl.startsWith(`${buildApiUrl}/booru/`) && reqUrl.includes('/posts'))
    ).toBe(true)
    expect(booruRequests.filter((reqUrl) => reqUrl.startsWith(appOrigin))).toEqual([])
    expect(problems).toEqual([])
  }, 45000)

  it('targets the configured apiUrl for tag search after client-side navigation from a prerendered page to /', async () => {
    const page = await createTrackedPage()
    const problems = collectConsoleProblems(page)
    const booruRequests: string[] = []

    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/booru/')) {
        booruRequests.push(request.url())
      }
    })

    await page.route(`${buildApiUrl}/booru/**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          data: [{ name: 'solo', count: 1234, type: 'general' }]
        })
      })
    })

    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })
    const appOrigin = new URL(page.url()).origin

    await pushRoute(page, '/')
    const searchInput = page.getByRole('combobox')
    await searchInput.waitFor({ state: 'visible' })
    await searchInput.fill('solo')

    await expect
      .poll(() =>
        booruRequests.some((reqUrl) => reqUrl.startsWith(`${buildApiUrl}/booru/`) && reqUrl.includes('/tags'))
      )
      .toBe(true)
    expect(booruRequests.filter((reqUrl) => reqUrl.startsWith(appOrigin))).toEqual([])
    expect(problems).toEqual([])
  }, 45000)
})

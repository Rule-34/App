import { describe, expect, it } from 'vitest'
import { fetch, setup, url } from '@nuxt/test-utils'
import { mockPostsPage0 } from './posts.mock-data'
import {
  collectConsoleProblems,
  collectPostsRequests,
  defaultSetupConfig,
  readNuxtError,
  scrollToRow,
  seedLocalStorage,
  useTrackedPageFactory
} from '../helper'
import { expiredSession, premiumSession, signInAsExpiredUser, signInAsPremiumUser } from '../pocketbase-mock'
import { popunderProviders, pushAdProviders } from '../../app/composables/useAdvertisements'
import { premiumBooruPreviewLimit as previewPostLimit } from '../../app/assets/js/promotions'
import { defaultPostsPerPage } from '../../app/composables/useUserSettings'
import { project } from '../../config/project'

const { authValue, record } = premiumSession
const { email, username: license } = record
const { authValue: expiredAuthValue, record: expiredRecord } = expiredSession
const { email: expiredEmail, username: expiredLicense } = expiredRecord

/** CSP nonces are random per request; everything else must be identical for every visitor. */
const withoutNonces = (html: string) =>
  html
    .replace(/nonce="[^"]*"/g, 'nonce=""')
    // Query cache timestamps in the serialized state
    .replace(/\b1\d{12}\b/g, '0')
    // Homepage featured cards pick one public image per request. That choice is not the visitor.
    // The payload escapes slashes as \u002F, so both forms have to collapse to the same string.
    .replace(/featured(?:\\u002F|\/)(?:[^"'\\]|\\u002F)+/g, 'featured/normalized')

/** Only free visitors get the AI button (a placeholder in the SSR HTML, the real one after hydration). */
const freeOnlyButton = 'button[aria-label="Chat with AI"]'

/** First difference between two documents, so a failure points at the markup that depends on the visitor. */
function firstDifference(a: string, b: string) {
  let index = 0

  while (index < a.length && index < b.length && a[index] === b[index]) index++

  if (index === a.length && index === b.length) return null

  return { at: index, anonymous: a.slice(index - 80, index + 160), premium: b.slice(index - 80, index + 160) }
}

describe('Server rendering does not depend on the visitor', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  describe('shared HTML', () => {
    it.each([
      '/',
      '/posts/safebooru.org',
      '/es/posts/safebooru.org',
      '/posts/safebooru.org/hair_bun',
      '/posts/gelbooru.com',
      '/posts/gelbooru.com/hair_bun',
      '/settings',
      '/premium/dashboard',
      '/premium/sign-in'
    ])(
      'is identical for anonymous, active premium, and expired visitors and carries no account data: %s',
      async (path) => {
        const [anonymous, premium, expired] = await Promise.all([
          fetch(path).then((response) => response.text()),
          fetch(path, { headers: { cookie: `pb_auth=${authValue}` } }).then((response) => response.text()),
          fetch(path, { headers: { cookie: `pb_auth=${expiredAuthValue}` } }).then((response) => response.text())
        ])

        expect(firstDifference(withoutNonces(anonymous), withoutNonces(premium))).toBeNull()
        expect(firstDifference(withoutNonces(anonymous), withoutNonces(expired))).toBeNull()
        expect(premium).not.toContain(email)
        expect(premium).not.toContain(license)
        expect(expired).not.toContain(expiredEmail)
        expect(expired).not.toContain(expiredLicense)
      }
    )
  })

  describe('hydration', () => {
    it.each(['cookie', 'localStorage'] as const)(
      'hydrates a premium visitor (%s session) from the anonymous HTML without errors',
      async (via) => {
        const page = await createTrackedPage()
        const problems = collectConsoleProblems(page)
        await signInAsPremiumUser(page, via)

        await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
        await page.getByTestId(`safebooru.org-${mockPostsPage0.data[0].id}`).first().waitFor({ state: 'visible' })

        // The premium UI is applied once the app has mounted
        await expect.poll(() => page.locator(freeOnlyButton).count()).toBe(0)
        expect(await readNuxtError(page)).toBeNull()
        expect(problems).toEqual([])
      },
      45000
    )

    it('shows a premium visitor their dashboard and keeps the account out of the anonymous response', async () => {
      const response = await fetch('/premium/dashboard', { redirect: 'manual' })
      const html = await response.text()

      expect(html).not.toContain(email)
      expect(html).not.toContain(license)

      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await signInAsPremiumUser(page, 'cookie')

      await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
      await page.getByText(email, { exact: true }).waitFor({ state: 'visible' })

      expect(page.url()).toContain('/premium/dashboard')
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('sends an anonymous visitor away from the dashboard', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
      await page.waitForURL('**/premium/sign-in**')

      expect(await page.getByText(email).count()).toBe(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('keeps an anonymous visitor on the free UI', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
      await page.getByTestId(`safebooru.org-${mockPostsPage0.data[0].id}`).first().waitFor({ state: 'visible' })

      expect(await page.locator(freeOnlyButton).count()).toBeGreaterThan(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)
  })

  describe('sidebar and account states', () => {
    const savedPostsPath = `/premium/saved-posts/${project.urls.production.hostname}`
    const externalAdHosts = new Set(
      [...popunderProviders, ...pushAdProviders]
        .map(({ id }) => {
          const normalized = id.replaceAll('\\/', '/')
          return URL.parse(normalized.startsWith('//') ? `https:${normalized}` : normalized)?.hostname
        })
        .filter((hostname): hostname is string => Boolean(hostname))
    )

    async function stubExternalAdScripts(page: Awaited<ReturnType<typeof createTrackedPage>>) {
      await page.route(
        (requestUrl) => externalAdHosts.has(requestUrl.hostname),
        (route) =>
          route.fulfill({
            status: 200,
            headers: { 'access-control-allow-origin': '*' },
            contentType: 'application/javascript',
            body: ''
          })
      )
    }

    it('shows Premium and Sign in for a signed-out visitor', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await stubExternalAdScripts(page)

      await page.goto(url('/'), { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Open main menu' }).click()

      const nav = page.getByRole('dialog').getByRole('navigation')
      await nav.waitFor({ state: 'visible' })

      expect(await nav.getByRole('link', { name: 'Premium', exact: true }).getAttribute('href')).toBe('/premium')
      expect(await nav.getByRole('link', { name: 'Sign in', exact: true }).getAttribute('href')).toBe(
        '/premium/sign-in'
      )
      expect(await nav.getByRole('link', { name: 'Saved Posts', exact: true }).count()).toBe(0)
      expect(await nav.getByRole('link', { name: 'Account', exact: true }).count()).toBe(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('shows Premium (dashboard) and Saved posts for an active Premium member and hides the expired banner', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await signInAsPremiumUser(page, 'cookie')

      await page.goto(url('/'), { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Open main menu' }).click()

      const nav = page.getByRole('dialog').getByRole('navigation')
      await nav.waitFor({ state: 'visible' })

      await expect
        .poll(() => nav.getByRole('link', { name: 'Premium', exact: true }).getAttribute('href'))
        .toBe('/premium/dashboard')
      expect(await nav.getByRole('link', { name: 'Saved Posts', exact: true }).getAttribute('href')).toBe(
        savedPostsPath
      )
      expect(await nav.getByRole('link', { name: 'Sign in', exact: true }).count()).toBe(0)
      expect(await nav.getByRole('link', { name: 'Account', exact: true }).count()).toBe(0)

      await nav.getByRole('link', { name: 'Premium', exact: true }).click()
      await page.waitForURL('**/premium/dashboard')
      await page.getByRole('heading', { name: 'Account', exact: true }).waitFor({ state: 'visible' })

      expect(await page.getByText(email, { exact: true }).isVisible()).toBe(true)
      expect(await page.getByRole('heading', { name: 'Your Premium has ended' }).count()).toBe(0)
      expect(await page.getByRole('link', { name: /Saved searches/i }).isVisible()).toBe(true)
      expect(await page.getByRole('link', { name: /More hentai sites/i }).isVisible()).toBe(true)
      expect(
        await page
          .getByText('This button opens the shop where you bought Premium so you can manage or cancel your plan.', {
            exact: true
          })
          .isVisible()
      ).toBe(true)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('shows Premium, Saved posts, and Account for a signed-in former member and opens the expired Account page and sub-pages', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await stubExternalAdScripts(page)
      await signInAsExpiredUser(page, 'cookie')

      await page.goto(url('/'), { waitUntil: 'networkidle' })
      await page.getByRole('button', { name: 'Open main menu' }).click()

      const nav = page.getByRole('dialog').getByRole('navigation')
      await nav.waitFor({ state: 'visible' })

      await expect.poll(() => nav.getByRole('link', { name: 'Account', exact: true }).count()).toBe(1)
      expect(await nav.getByRole('link', { name: 'Premium', exact: true }).getAttribute('href')).toBe('/premium')
      expect(await nav.getByRole('link', { name: 'Saved Posts', exact: true }).getAttribute('href')).toBe(
        savedPostsPath
      )
      expect(await nav.getByRole('link', { name: 'Account', exact: true }).getAttribute('href')).toBe(
        '/premium/dashboard'
      )
      expect(await nav.getByRole('link', { name: 'Sign in', exact: true }).count()).toBe(0)

      await nav.getByRole('link', { name: 'Account', exact: true }).click()
      await page.waitForURL('**/premium/dashboard')
      await page.getByRole('heading', { name: 'Account', exact: true }).waitFor({ state: 'visible' })

      expect(await page.getByText(expiredEmail, { exact: true }).isVisible()).toBe(true)
      expect(await page.getByRole('heading', { name: 'Your Premium has ended', exact: true }).isVisible()).toBe(true)
      expect(
        await page
          .getByText('Inactive accounts stay open for 18 months, and we email you 1 month before removing them.', {
            exact: true
          })
          .isVisible()
      ).toBe(true)
      expect(await page.getByRole('link', { name: 'Rejoin Premium', exact: true }).getAttribute('href')).toBe(
        '/premium#pricing'
      )

      await page.getByRole('link', { name: /Saved searches/i }).click()
      await page.waitForURL('**/premium/tag-collections')
      await page.getByRole('heading', { name: 'Saved searches', exact: true }).waitFor({ state: 'visible' })

      await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
      await page.getByRole('link', { name: /More hentai sites/i }).click()
      await page.waitForURL('**/premium/additional-boorus')
      await page.getByRole('heading', { name: 'More hentai sites', exact: true }).waitFor({ state: 'visible' })

      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)
  })

  describe('premium-only booru preview', () => {
    const promotion = '[data-testid="premium-booru-promotion"]'

    const firstPostId = mockPostsPage0.data[0].id

    it.each([
      ['/posts/gelbooru.com', `data-testid="gelbooru.com-${firstPostId}"`],
      ['/posts/gelbooru.com/hair_bun', `#${firstPostId}`]
    ])('renders posts in the shared HTML and lets search engines index them: %s', async (path, firstPost) => {
      const response = await fetch(path, { redirect: 'manual' })
      const html = await response.text()

      expect(response.status).toBe(200)
      expect(html).not.toMatch(/<meta[^>]+name="robots"[^>]+noindex/)
      expect(html).toContain(firstPost)
    })

    it('shows a free visitor the first posts, then the premium promotion', async () => {
      expect(mockPostsPage0.data.length).toBeGreaterThan(previewPostLimit)

      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.goto(url('/posts/gelbooru.com?tags=hair_bun'), { waitUntil: 'networkidle' })
      await scrollToRow(page, previewPostLimit)

      await expect.poll(() => page.locator(`li[data-index="${previewPostLimit}"] ${promotion}`).count()).toBe(1)
      expect(await page.locator(`li[data-index="${previewPostLimit + 1}"]`).count()).toBe(0)
      expect(await page.getByTestId('load-next-page').count()).toBe(0)
      expect(new URL(page.url()).pathname).toBe('/posts/gelbooru.com')
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('opens the preview from the domain menu, with the premium badge', async () => {
      const page = await createTrackedPage()

      await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
      await page.getByTestId('domain-selector').click()

      const option = page.getByRole('option', { name: /gelbooru\.com/i }).first()
      await option.waitFor({ state: 'visible' })
      expect(await option.textContent()).toContain('Premium')

      await option.click()
      await page.waitForURL('**/posts/gelbooru.com')
      await page.getByTestId(`gelbooru.com-${mockPostsPage0.data[0].id}`).first().waitFor({ state: 'visible' })

      expect(await page.getByRole('dialog').count()).toBe(0)
      // The origin only works through imgproxy, even on a client-side navigation
      expect(await page.locator('li[data-index="0"] img').first().getAttribute('src')).toContain(
        project.imgproxy.baseUrl
      )
    }, 45000)

    it('shows a premium visitor every post on a cold load', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await signInAsPremiumUser(page, 'cookie')

      await page.goto(url('/posts/gelbooru.com'), { waitUntil: 'networkidle' })
      await page.getByTestId(`gelbooru.com-${mockPostsPage0.data[0].id}`).first().waitFor({ state: 'visible' })
      await scrollToRow(page, previewPostLimit + 1)

      expect(await page.locator(promotion).count()).toBe(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it.each([
      '/posts/gelbooru.com?page=3',
      '/posts/gelbooru.com?tags=hair_bun|1girl',
      '/posts/gelbooru.com?filter[sort]=score'
    ])(
      'shows a free visitor only the premium promotion beyond the preview: %s',
      async (path) => {
        const page = await createTrackedPage()
        const problems = collectConsoleProblems(page)
        const requests = collectPostsRequests(page)

        const html = await (await fetch(path)).text()
        expect(html).not.toContain(`data-testid="gelbooru.com-${firstPostId}"`)

        await page.goto(url(path), { waitUntil: 'networkidle' })

        await expect.poll(() => page.locator(promotion).count()).toBe(1)
        expect(await page.locator('li[data-index]').count()).toBe(0)
        expect(requests).toEqual([])
        expect(await readNuxtError(page)).toBeNull()
        expect(problems).toEqual([])
      },
      45000
    )

    it('previews at the default page size, whatever the posts-per-page setting', async () => {
      const page = await createTrackedPage()
      const requests = collectPostsRequests(page)

      await seedLocalStorage(page, { 'settings-postsPerPage': '7' })
      await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
      await page.getByTestId('domain-selector').click()
      await page
        .getByRole('option', { name: /gelbooru\.com/i })
        .first()
        .click()
      await page.getByTestId(`gelbooru.com-${firstPostId}`).first().waitFor({ state: 'visible' })

      const gelbooruLimits = requests
        .filter((params) => params.get('baseEndpoint') === 'gelbooru.com')
        .map((params) => params.get('limit'))
      expect(gelbooruLimits).toEqual([String(defaultPostsPerPage)])
    }, 45000)

    it('hydrates a premium visitor with a stored page size, then loads that size', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const requests = collectPostsRequests(page)
      await signInAsPremiumUser(page, 'cookie')
      await seedLocalStorage(page, { 'settings-postsPerPage': '40' })

      await page.goto(url('/posts/gelbooru.com'), { waitUntil: 'networkidle' })
      await page.getByTestId(`gelbooru.com-${firstPostId}`).first().waitFor({ state: 'visible' })
      await scrollToRow(page, previewPostLimit + 1)

      await expect
        .poll(() =>
          requests
            .filter((params) => params.get('baseEndpoint') === 'gelbooru.com')
            .map((params) => params.get('limit'))
        )
        .toContain('40')
      expect(await page.locator(promotion).count()).toBe(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)

    it('loads the requested page for a premium visitor', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const requests = collectPostsRequests(page)
      await signInAsPremiumUser(page, 'cookie')

      await page.goto(url('/posts/gelbooru.com?page=3'), { waitUntil: 'networkidle' })
      await expect.poll(() => page.locator('li[data-index="0"]').count()).toBe(1)

      expect(requests.map((params) => params.get('pageID'))).toEqual(['3'])
      expect(await page.locator(promotion).count()).toBe(0)
      expect(await readNuxtError(page)).toBeNull()
      expect(problems).toEqual([])
    }, 45000)
  })
})

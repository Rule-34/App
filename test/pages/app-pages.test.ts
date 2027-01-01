import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { collectConsoleProblems, defaultSetupConfig, pushRoute, useTrackedPageFactory } from '../helper'
import { signInAsPremiumUser } from '../pocketbase-mock'

describe('App pages', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  describe('Home page /', () => {
    it('renders', async () => {
      const page = await createTrackedPage('/')

      const heading = page.locator('h1', { hasText: 'App' })
      await heading.waitFor({ state: 'visible' })
      expect(await heading.isVisible()).toBe(true)
    }, 30000)

    it('redirects to /posts with query params', async () => {
      // Arrange
      const page = await createTrackedPage('/?domain=safebooru.org&page=3&tags=cat|black_hair')

      // Act
      await page.waitForSelector('h1')

      // Assert
      const currentUrl = new URL(page.url())

      expect(currentUrl.pathname).toBe('/posts/safebooru.org')
      expect(currentUrl.searchParams.get('domain')).toBe(null)
      expect(currentUrl.searchParams.get('page')).toBe('3')
      expect(currentUrl.searchParams.get('tags')).toBe('cat|black_hair')
    }, 30000)

    it('links featured tags directly to post results', async () => {
      const page = await createTrackedPage('/')

      const animatedLink = page.locator('a:has(img[alt="Featured tag: Animated (video)"])').first()
      await animatedLink.waitFor({ state: 'visible' })

      const href = await animatedLink.getAttribute('href')
      expect(href).toContain('/posts/rule34.xxx?tags=animated')
      expect(href).not.toContain('/posts/rule34.xxx/animated')
    }, 30000)
  })

  describe('Settings page /settings', () => {
    it('renders', async () => {
      const page = await createTrackedPage('/settings')

      await page.waitForSelector('h1')

      expect(await page.textContent('h1')).toBe('Settings')
    })

    it('shows the first lazy toast after rendering the toaster', async () => {
      const page = await createTrackedPage('/settings')

      await page.getByRole('button', { name: /Tag block list None/ }).click()
      await page.getByRole('option', { name: 'Custom' }).click()

      await page
        .getByText('You need to be a Premium member to use the custom blocklist')
        .waitFor({ state: 'visible', timeout: 5000 })
    }, 15000)
  })

  describe('Other sites page /other-sites', () => {
    it('renders', async () => {
      const page = await createTrackedPage('/other-sites')

      await page.waitForSelector('h1')

      expect(await page.textContent('h1')).toBe('Other sites')
    })

    it('keeps existing partner links intact and shows Sponsored Partners with tracking for free users', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.route('https://matomo.akbal.dev/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      )
      await page.context().route('https://crushon.ai/**', (route) => route.fulfill({ status: 200, body: 'ok' }))
      await page.goto(url('/other-sites'), { waitUntil: 'networkidle' })

      expect(await page.getByRole('link', { name: 'hentaiporn.app' }).isVisible()).toBe(true)
      expect(await page.getByRole('link', { name: 'theporndude.com' }).isVisible()).toBe(true)

      const sponsoredSection = page.getByTestId('sponsored-partners')
      await sponsoredSection.waitFor({ state: 'visible', timeout: 10000 })
      expect(await sponsoredSection.textContent()).toContain('Sponsored Partners')
      expect(await sponsoredSection.textContent()).toContain('Sponsored')

      const partnerLink = sponsoredSection.getByRole('link', { name: 'crushon.ai' })
      expect(await partnerLink.getAttribute('target')).toBe('_blank')
      expect(await partnerLink.getAttribute('rel')).toBe('sponsored nofollow noopener')

      const href = await partnerLink.getAttribute('href')
      expect(href).toBeTruthy()
      const parsedHref = new URL(href!)
      expect(parsedHref.origin).toBe('https://crushon.ai')
      expect(parsedHref.searchParams.get('subid')).toBe('other_sites')

      const popupPromise = page.waitForEvent('popup').catch(() => null)
      await partnerLink.click()
      const popup = await popupPromise
      await popup?.close()

      const matomoEvents = await page.evaluate(() => (window as unknown as { _paq?: unknown[][] })._paq ?? [])
      expect(matomoEvents).toContainEqual(['trackEvent', 'Affiliate', 'Click', 'crushon:other_sites:row'])
      expect(problems).toEqual([])
    }, 30000)

    it('resolves CF-IPCountry tier1 bucket on cold prerendered /other-sites and across prerendered entry pages', async () => {
      const page = await createTrackedPage(undefined, { extraHTTPHeaders: { 'CF-IPCountry': 'US' } })
      const problems = collectConsoleProblems(page)

      await page.route('https://matomo.akbal.dev/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      )
      await page.context().route('https://crushon.ai/**', (route) => route.fulfill({ status: 200, body: 'ok' }))
      await page.goto(url('/other-sites'), { waitUntil: 'networkidle' })

      const partnerLink = page.getByTestId('sponsored-partners').getByRole('link', { name: 'crushon.ai' })
      await partnerLink.waitFor({ state: 'visible', timeout: 10000 })

      const popupPromise = page.waitForEvent('popup').catch(() => null)
      await partnerLink.click()
      const popup = await popupPromise
      await popup?.close()

      const matomoEvents = await page.evaluate(() => (window as unknown as { _paq?: unknown[][] })._paq ?? [])
      expect(matomoEvents).toContainEqual(['trackEvent', 'Affiliate', 'Click', 'crushon:other_sites:tier1'])

      // Also verify landing on another prerendered page (e.g. /legal) preserves tier1 on subsequent searches
      const legalPage = await createTrackedPage(undefined, { extraHTTPHeaders: { 'CF-IPCountry': 'US' } })
      await legalPage.route('https://matomo.akbal.dev/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      )
      await legalPage.context().route('https://crushon.ai/**', (route) => route.fulfill({ status: 200, body: 'ok' }))
      await legalPage.goto(url('/legal'), { waitUntil: 'networkidle' })
      await pushRoute(legalPage, '/posts/safebooru.org?tags=empty_test')

      const chatLink = legalPage.getByTestId('no-results-chat-ai')
      await chatLink.waitFor({ state: 'visible', timeout: 10000 })

      const chatPopup = legalPage.waitForEvent('popup').catch(() => null)
      await chatLink.click()
      const opened = await chatPopup
      await opened?.close()

      const searchEvents = await legalPage.evaluate(() => (window as unknown as { _paq?: unknown[][] })._paq ?? [])
      expect(searchEvents).toContainEqual(['trackEvent', 'Affiliate', 'Click', 'crushon:no_results:tier1'])
      expect(problems).toEqual([])
    }, 45000)

    it('preserves SSR CF-IPCountry tier1 bucket across navigation to /other-sites', async () => {
      const page = await createTrackedPage(undefined, { extraHTTPHeaders: { 'CF-IPCountry': 'US' } })

      await page.route('https://matomo.akbal.dev/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
      )
      await page.context().route('https://crushon.ai/**', (route) => route.fulfill({ status: 200, body: 'ok' }))
      await page.goto(url('/'), { waitUntil: 'networkidle' })
      await pushRoute(page, '/other-sites')

      const partnerLink = page.getByTestId('sponsored-partners').getByRole('link', { name: 'crushon.ai' })
      await partnerLink.waitFor({ state: 'visible', timeout: 10000 })

      const popupPromise = page.waitForEvent('popup').catch(() => null)
      await partnerLink.click()
      const popup = await popupPromise
      await popup?.close()

      const matomoEvents = await page.evaluate(() => (window as unknown as { _paq?: unknown[][] })._paq ?? [])
      expect(matomoEvents).toContainEqual(['trackEvent', 'Affiliate', 'Click', 'crushon:other_sites:tier1'])
    }, 30000)

    it('hides Sponsored Partners for Premium users while keeping existing links intact', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      await signInAsPremiumUser(page, 'cookie')

      await page.goto(url('/other-sites'), { waitUntil: 'networkidle' })
      await page.waitForSelector('h1')

      expect(await page.getByRole('link', { name: 'hentaiporn.app' }).isVisible()).toBe(true)
      expect(await page.getByRole('link', { name: 'theporndude.com' }).isVisible()).toBe(true)
      expect(await page.getByTestId('sponsored-partners').count()).toBe(0)
      expect(problems).toEqual([])
    }, 30000)
  })

  describe('Premium page /premium', () => {
    it('shows the image strip only for the VisualFirst variation', async () => {
      const strip = '[data-testid="premium-visual-strip"]'

      const visual = await createTrackedPage('/premium?pk_ab_test=VisualFirst')
      await visual.waitForSelector(strip, { timeout: 20000 })
      expect(await visual.locator(`${strip} img`).count()).toBe(4)

      const original = await createTrackedPage('/premium?pk_ab_test=original')
      await original.getByRole('heading', { level: 1 }).waitFor({ state: 'visible' })
      await original.waitForLoadState('networkidle')
      expect(await original.locator(strip).count()).toBe(0)
    }, 60000)
  })
})

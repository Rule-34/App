import { describe, expect, it } from 'vitest'
import { setup } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory } from '../helper'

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
    it('renders and links quietly to /advertise alongside existing sites', async () => {
      const page = await createTrackedPage('/other-sites')

      await page.waitForSelector('h1')

      expect(await page.textContent('h1')).toBe('Other sites')
      expect(await page.locator('main a[href*="hentaiporn.app"]').count()).toBe(1)
      expect(await page.locator('main a[href="https://theporndude.com"]').count()).toBe(1)

      const advertiseLink = page.locator('main a[href="/advertise"]')
      expect(await advertiseLink.count()).toBe(1)
      await advertiseLink.click()
      await page.waitForURL('**/advertise')
      expect(await page.textContent('h1')).toBe('Advertise')
    }, 30000)
  })

  describe('Legal page /legal', () => {
    it('places the /advertise link after Contact and navigates to /advertise', async () => {
      const page = await createTrackedPage('/legal')

      await page.waitForSelector('h1')

      const itemHeadings = await page.locator('main ol > li h2').allTextContents()
      expect(itemHeadings.indexOf('Advertise')).toBe(itemHeadings.indexOf('Contact') + 1)

      const advertiseLink = page.locator('main a[href="/advertise"]')
      expect(await advertiseLink.count()).toBe(1)
      await advertiseLink.click()
      await page.waitForURL('**/advertise')
      expect(await page.textContent('h1')).toBe('Advertise')
    }, 30000)
  })

  describe('Advertise page /advertise', () => {
    it('renders verified audience, placements, terms, and inquiry email without nav clutter', async () => {
      const page = await createTrackedPage('/advertise')

      await page.waitForSelector('h1')

      expect(await page.textContent('h1')).toBe('Advertise')

      const mainText = await page.locator('main').textContent()
      expect(mainText).toContain('5M+ monthly visits')
      expect(mainText).toContain('~90% mobile')
      expect(mainText).toContain('~41% Tier-1 countries')
      expect(mainText).toContain('In-Feed Card')
      expect(mainText).toContain('Homepage Featured Card')
      expect(mainText).toContain('AI Character Menu Hybrid')
      expect(mainText).toContain('Sidebar Link')
      expect(mainText).toContain('Social / Blog sponsorship')
      expect(mainText).toContain('USDT TRC20 / BTC')
      expect(mainText).toContain('no PayPal')
      expect(mainText).toContain('no pre-rolls, sliders, or tab hijacking')
      expect(mainText).toContain('proposed monthly budget')

      const mailtoLink = page.locator('main a[href="mailto:contact@r34.app"]')
      expect(await mailtoLink.count()).toBe(1)
      expect(await mailtoLink.textContent()).toContain('contact@r34.app')
      expect(await page.locator('header a[href="/advertise"], nav a[href="/advertise"]').count()).toBe(0)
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

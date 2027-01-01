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

    it('explains the site and monthly giveaway link while keeping the newsletter form contract', async () => {
      const page = await createTrackedPage('/')

      await page
        .getByText('Free Rule 34 hentai: videos, GIFs and images from many sites, in one search.')
        .waitFor({ state: 'visible' })

      await page.getByRole('heading', { name: 'Win a free month without ads' }).waitFor({ state: 'visible' })
      await page
        .getByText(
          'One person wins every month. Leave your email, and we send you the link to enter each month. We also email you when Premium is on sale.'
        )
        .waitFor({ state: 'visible' })

      const submitButton = page.getByRole('button', { name: 'Sign me up' })
      await submitButton.waitFor({ state: 'visible' })

      const form = page.locator('form', { has: submitButton })
      expect(await form.getAttribute('action')).toBe(
        'https://mailcoach.akbal.dev/subscribe/a97031df-b6c5-47f3-8c09-1d373fcc907d'
      )
      expect(await form.getAttribute('method')).toBe('post')
      expect(await form.getAttribute('target')).toBe('_blank')

      await form.locator('input[name="email"]').fill('reader@example.test')

      const fields = await form.evaluate((element) =>
        Object.fromEntries(new FormData(element as HTMLFormElement).entries())
      )
      expect(fields).toEqual({ email: 'reader@example.test', name: '' })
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

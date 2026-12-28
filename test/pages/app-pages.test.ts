import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, seedLocalStorage, useTrackedPageFactory } from '../helper'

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
  })

  describe('Visit-count popups', () => {
    // The app counts the current visit on load, so the stored count starts one below it
    async function visit(count: number, closed: string[]) {
      const page = await createTrackedPage()
      await seedLocalStorage(page, {
        'statistics-appOpenedCount': String(count - 1),
        ...Object.fromEntries(closed.map((key) => [key, 'true']))
      })
      await page.goto(url('/'))

      return page
    }

    it.each([
      [3, [], 'Install the App?'],
      [6, ['prompt-installPwa'], 'Got a minute?'],
      [9, ['prompt-installPwa', 'prompt-feedback-v2'], 'Join our newsletter']
    ])(
      'opens the popup due at visit %i',
      async (count, closed, text) => {
        const page = await visit(count, closed)

        await page.getByRole('dialog').getByText(text).first().waitFor({ state: 'visible', timeout: 15000 })
      },
      30000
    )

    // 'prompt-review' is left over in the storage of visitors who saw a popup that no longer exists
    it.each([[[]], [['prompt-review']]])(
      'opens nothing from visit 12 once the other popups are closed, with leftover keys %j',
      async (leftover) => {
        const page = await visit(12, ['prompt-installPwa', 'prompt-feedback-v2', 'prompt-newsletter', ...leftover])
        await page.waitForLoadState('networkidle')
        // Popups open 3 seconds after the app is ready
        await page.waitForTimeout(6000)

        expect(await page.getByRole('dialog').count()).toBe(0)
        // eslint-disable-next-line no-restricted-properties -- Playwright page.evaluate runs in the browser outside Vue
        expect(await page.evaluate(() => window.localStorage.getItem('statistics-appOpenedCount'))).toBe('12')
      },
      30000
    )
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

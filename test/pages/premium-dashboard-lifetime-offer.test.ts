import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { collectConsoleProblems, defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { addPocketBaseAuthCookie, createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

const DAY_MS = 24 * 60 * 60 * 1000
const SALE_DATE = '2026-12-28T12:00:00Z'
const FULL_PRICE_DATE = '2026-12-10T12:00:00Z'
const LIFETIME_CHECKOUT = 'https://refinedsoft.sell.app/product/premium-lifetime'

type DashboardUser = {
  email?: string
  username?: string
  subscription_expires_at: string
  billing_source?: string | null
}

async function openDashboard(
  page: TrackedPage,
  options: {
    date: string
    user: DashboardUser
    path?: string
    viewport?: { width: number; height: number }
  }
) {
  const { date, user, path = '/premium/dashboard', viewport } = options

  if (viewport) {
    await page.setViewportSize(viewport)
  }

  await page.route('https://matomo.akbal.dev/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  )
  await page
    .context()
    .route('https://refinedsoft.sell.app/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Checkout</body></html>' })
    )

  await page.clock.install({ time: new Date(date) })

  const record = {
    id: 'test-member-1',
    collectionName: 'users',
    verified: true,
    email: user.email ?? 'member+tag@example.test',
    username: user.username ?? 'SHOP2-TEST-001',
    subscription_expires_at: user.subscription_expires_at,
    billing_source: user.billing_source ?? null
  }

  const pocketBase = createPocketBaseMockState({ authRecord: record })
  await mockPocketBase(page, pocketBase)
  await addPocketBaseAuthCookie(page, url('/'), record)

  await page.goto(url(path), { waitUntil: 'networkidle' })
  await page.getByText(record.email, { exact: true }).waitFor({ state: 'visible' })
}

async function readMatomoEvents(page: TrackedPage) {
  return page.evaluate(() => {
    const queue = (window as Window & { _paq?: unknown[][] })._paq ?? []
    return queue.filter((item) => Array.isArray(item) && item[0] === 'trackEvent')
  })
}

describe('Premium dashboard Lifetime upgrade offer', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  describe('visibility rules', () => {
    it('shows the offer to an active non-Lifetime member between header and Premium Features', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await openDashboard(page, {
        date: SALE_DATE,
        user: {
          subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })

      const isPlacedBeforeFeatures = await page.evaluate(() => {
        const header = document.querySelector('h1')
        const offer = document.querySelector('[data-testid="lifetime-offer-card"]')
        const features = Array.from(document.querySelectorAll('h2')).find((h) => h.textContent?.includes('Premium'))
        if (!header || !offer || !features) return false

        return (
          Boolean(header.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          Boolean(offer.compareDocumentPosition(features) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
      })

      expect(isPlacedBeforeFeatures).toBe(true)
      expect(problems).toEqual([])
    }, 45000)

    it('shows the offer when subscription expires within 400 days (yearly plan)', async () => {
      const page = await createTrackedPage()

      await openDashboard(page, {
        date: FULL_PRICE_DATE,
        user: {
          subscription_expires_at: new Date(Date.parse(FULL_PRICE_DATE) + 365 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      await page.getByTestId('lifetime-offer-card').waitFor({ state: 'visible' })
    }, 45000)

    it.each([
      ['Lifetime (year 2999)', '2999-12-31T00:00:00.000Z', '/premium/dashboard'],
      ['more than 400 days away', new Date(Date.parse(SALE_DATE) + 401 * DAY_MS).toISOString(), '/premium/dashboard'],
      ['expired account', new Date(Date.parse(SALE_DATE) - DAY_MS).toISOString(), '/premium/dashboard'],
      [
        'initial login after purchase',
        new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
        '/premium/dashboard?initialLogin=true'
      ]
    ])(
      'hides the offer for %s',
      async (_label, expiresAt, path) => {
        const page = await createTrackedPage()

        await openDashboard(page, {
          date: SALE_DATE,
          path,
          user: {
            subscription_expires_at: expiresAt,
            billing_source: 'stripe_llc'
          }
        })

        expect(await page.getByTestId('lifetime-offer-card').count()).toBe(0)
        expect(await readMatomoEvents(page)).toEqual([])
      },
      45000
    )
  })

  describe('pricing, checkout link and Matomo events', () => {
    it('shows sale badge, struck-through regular price, sale date, coupon and encoded email during a sale', async () => {
      const page = await createTrackedPage(undefined, { timezoneId: 'UTC' })
      const email = 'member+plus@example.test'

      await openDashboard(page, {
        date: SALE_DATE,
        user: {
          email,
          subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })

      const cardText = (await card.innerText()).replace(/\s+/g, ' ')
      expect(await page.getByTestId('lifetime-offer-badge').innerText()).toBe('30% OFF')
      expect(await page.getByTestId('lifetime-offer-original-price').innerText()).toBe('€199.99')
      expect(await page.getByTestId('lifetime-offer-price').innerText()).toBe('€139.99')
      expect(await page.getByTestId('lifetime-offer-sale-until').innerText()).toBe('New Year sale until 3 January')
      expect(cardText).not.toContain('699.99')

      const cta = page.getByTestId('lifetime-offer-cta')
      expect(await cta.innerText()).toBe('Get Lifetime for €139.99')
      expect(await cta.getAttribute('target')).toBe('_blank')
      expect(await cta.getAttribute('rel')).toContain('noopener')
      expect(await cta.getAttribute('rel')).toContain('noreferrer')
      expect(await cta.getAttribute('class')).toContain('matomo_ignore')
      expect(await cta.getAttribute('href')).toBe(
        `${LIFETIME_CHECKOUT}?coupon=NEW-YEAR&email=member%2Bplus%40example.test`
      )

      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])

      // Activate CTA with keyboard (Enter) and verify new tab + Matomo click event without email
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        cta.focus().then(() => page.keyboard.press('Enter'))
      ])
      expect(popup.url()).toBe(`${LIFETIME_CHECKOUT}?coupon=NEW-YEAR&email=member%2Bplus%40example.test`)
      await popup.close()

      // Middle-click counts as a click; right-click does not
      const [middlePopup] = await Promise.all([page.context().waitForEvent('page'), cta.click({ button: 'middle' })])
      await middlePopup.close()
      await cta.click({ button: 'right' })

      const eventsAfterClick = await readMatomoEvents(page)
      expect(eventsAfterClick).toEqual([
        ['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026'],
        ['trackEvent', 'Premium', 'Lifetime Offer Click', 'new-year-2026'],
        ['trackEvent', 'Premium', 'Lifetime Offer Click', 'new-year-2026']
      ])
      expect(JSON.stringify(eventsAfterClick)).not.toContain(email)
      expect(JSON.stringify(eventsAfterClick)).not.toContain('member%2Bplus')
    }, 45000)

    it('matches the sale banner end date when Christmas rolls into New Year on 20 December', async () => {
      const page = await createTrackedPage(undefined, { timezoneId: 'UTC' })
      const christmasDate = '2026-12-20T12:00:00Z'

      await openDashboard(page, {
        date: christmasDate,
        user: {
          email: 'member+xmas@example.test',
          subscription_expires_at: new Date(Date.parse(christmasDate) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      await page.getByTestId('lifetime-offer-card').waitFor({ state: 'visible' })
      expect(await page.getByTestId('lifetime-offer-badge').innerText()).toBe('30% OFF')
      expect(await page.getByTestId('lifetime-offer-original-price').innerText()).toBe('€199.99')
      expect(await page.getByTestId('lifetime-offer-price').innerText()).toBe('€139.99')
      expect(await page.getByTestId('lifetime-offer-sale-until').innerText()).toBe('Christmas sale until 3 January')
      expect(await page.getByTestId('lifetime-offer-cta').getAttribute('href')).toBe(
        `${LIFETIME_CHECKOUT}?coupon=CHRISTMAS&email=member%2Bxmas%40example.test`
      )
      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'christmas-2026']])
    }, 45000)

    it('shows only normal price with no badge or struck-through price outside a sale', async () => {
      const page = await createTrackedPage()
      const email = 'member+full@example.test'

      await openDashboard(page, {
        date: FULL_PRICE_DATE,
        user: {
          email,
          subscription_expires_at: new Date(Date.parse(FULL_PRICE_DATE) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })

      const cardText = (await card.innerText()).replace(/\s+/g, ' ')
      expect(await page.getByTestId('lifetime-offer-badge').count()).toBe(0)
      expect(await page.getByTestId('lifetime-offer-original-price').count()).toBe(0)
      expect(await page.getByTestId('lifetime-offer-sale-until').count()).toBe(0)
      expect(await page.getByTestId('lifetime-offer-price').innerText()).toBe('€199.99')
      expect(cardText).not.toContain('699.99')

      const cta = page.getByTestId('lifetime-offer-cta')
      expect(await cta.innerText()).toBe('Get Lifetime for €199.99')
      expect(await cta.getAttribute('href')).toBe(`${LIFETIME_CHECKOUT}?email=member%2Bfull%40example.test`)

      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'full-price']])

      const [popup] = await Promise.all([page.waitForEvent('popup'), cta.click()])
      await popup.close()

      expect(await readMatomoEvents(page)).toEqual([
        ['trackEvent', 'Premium', 'Lifetime Offer View', 'full-price'],
        ['trackEvent', 'Premium', 'Lifetime Offer Click', 'full-price']
      ])
    }, 45000)
  })

  describe('auto-cancel footnote', () => {
    it('shows the auto-cancel note for stripe_llc', async () => {
      const page = await createTrackedPage()

      await openDashboard(page, {
        date: SALE_DATE,
        user: {
          subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      expect(await page.getByTestId('lifetime-offer-auto-cancel-note').innerText()).toBe(
        'We end your current card plan for you.'
      )
    }, 45000)

    it.each(['stripe_old', 'sellapp_llc', 'kofi', 'patreon'])(
      'hides the auto-cancel note for billing_source=%s',
      async (billingSource) => {
        const page = await createTrackedPage()

        await openDashboard(page, {
          date: SALE_DATE,
          user: {
            username: 'LEGACY-LICENSE-1',
            subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
            billing_source: billingSource
          }
        })

        await page.getByTestId('lifetime-offer-card').waitFor({ state: 'visible' })
        expect(await page.getByTestId('lifetime-offer-auto-cancel-note').count()).toBe(0)
      },
      45000
    )
  })

  describe('localization and responsive fit', () => {
    it.each([
      ['de', '/de/premium/dashboard', 'Neujahrsangebot bis 3. Januar', '139,99 €'],
      ['ru', '/ru/premium/dashboard', 'Новогодняя распродажа до 3 января', '€139,99']
    ])(
      'renders localized copy without horizontal overflow at 320px for %s',
      async (_code, path, saleText, price) => {
        const page = await createTrackedPage(undefined, { timezoneId: 'UTC' })

        await openDashboard(page, {
          date: SALE_DATE,
          path,
          viewport: { width: 320, height: 800 },
          user: {
            subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
            billing_source: 'stripe_llc'
          }
        })

        await page.getByTestId('lifetime-offer-card').waitFor({ state: 'visible' })
        expect(await page.getByTestId('lifetime-offer-sale-until').innerText()).toBe(saleText)
        expect(await page.getByTestId('lifetime-offer-price').innerText()).toBe(price)

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth
        }))
        expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
      },
      45000
    )
  })
})

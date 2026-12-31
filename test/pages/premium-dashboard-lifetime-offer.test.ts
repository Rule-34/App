import { describe, expect, it } from 'vitest'
import { fetch, setup, url } from '@nuxt/test-utils'
import {
  collectConsoleProblems,
  defaultSetupConfig,
  pushRoute,
  seedLocalStorage,
  useTrackedPageFactory,
  type TrackedPage
} from '../helper'
import {
  addPocketBaseAuthCookie,
  createPocketBaseMockState,
  mockPocketBase,
  validPocketbaseToken
} from '../pocketbase-mock'

const DAY_MS = 24 * 60 * 60 * 1000
const SALE_DATE = '2026-12-28T12:00:00Z'
const FULL_PRICE_DATE = '2026-12-10T12:00:00Z'
const LIFETIME_CHECKOUT = 'https://refinedsoft.sell.app/product/premium-lifetime'
const DISMISSED_UNTIL_KEY = 'premium-lifetime-offer-dismissed-until'

function pocketBaseTimestamp(ms: number) {
  return new Date(ms).toISOString().replace('T', ' ')
}

type DashboardUser = {
  email?: string
  username?: string
  created?: string | null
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
    storage?: Record<string, string>
  }
) {
  const { date, user, path = '/premium/dashboard', viewport, storage } = options

  if (viewport) {
    await page.setViewportSize(viewport)
  }

  if (storage) {
    await seedLocalStorage(page, storage)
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

  const record: Record<string, unknown> = {
    id: 'test-member-1',
    collectionName: 'users',
    verified: true,
    email: user.email ?? 'member+tag@example.test',
    username: user.username ?? 'SHOP2-TEST-001',
    subscription_expires_at: user.subscription_expires_at,
    billing_source: user.billing_source ?? null
  }

  if (user.created !== null) {
    record.created = user.created ?? pocketBaseTimestamp(Date.parse(date) - 8 * DAY_MS)
  }

  const pocketBase = createPocketBaseMockState({ authRecord: record })
  await mockPocketBase(page, pocketBase)
  await addPocketBaseAuthCookie(page, url('/'), record)

  await page.goto(url(path), { waitUntil: 'networkidle' })
  await page.getByText(record.email as string, { exact: true }).waitFor({ state: 'visible' })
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

    it.each([
      ['PocketBase format (< 7 days)', pocketBaseTimestamp(Date.parse(SALE_DATE) - 7 * DAY_MS + 60 * 60 * 1000)],
      ['ISO format (< 7 days)', new Date(Date.parse(SALE_DATE) - 6 * DAY_MS).toISOString()],
      ['missing created', null],
      ['empty created', ''],
      ['unparseable created', 'not-a-timestamp'],
      ['zero string created', '0'],
      ['impossible calendar date', '2026-02-30 12:00:00.000Z']
    ])(
      'hides the offer for %s',
      async (_label, created) => {
        const page = await createTrackedPage()
        const problems = collectConsoleProblems(page)

        await openDashboard(page, {
          date: SALE_DATE,
          user: {
            created,
            subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
            billing_source: 'stripe_llc'
          }
        })

        expect(await page.getByTestId('lifetime-offer-card').count()).toBe(0)
        expect(await readMatomoEvents(page)).toEqual([])
        expect(problems).toEqual([])
      },
      45000
    )

    it.each([
      ['PocketBase format (exact 7 days)', pocketBaseTimestamp(Date.parse(SALE_DATE) - 7 * DAY_MS)],
      ['ISO format (>= 7 days)', new Date(Date.parse(SALE_DATE) - 10 * DAY_MS).toISOString()]
    ])(
      'shows the offer for %s',
      async (_label, created) => {
        const page = await createTrackedPage()
        const problems = collectConsoleProblems(page)

        await openDashboard(page, {
          date: SALE_DATE,
          user: {
            created,
            subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString(),
            billing_source: 'stripe_llc'
          }
        })

        await page.getByTestId('lifetime-offer-card').waitFor({ state: 'visible' })
        expect(problems).toEqual([])
      },
      45000
    )

    it('never serializes created or renders the offer card in SSR HTML', async () => {
      const created = '2026-12-01 08:15:30.456Z'
      const authCookie = encodeURIComponent(
        JSON.stringify({
          token: validPocketbaseToken,
          model: {
            id: 'ssr-member',
            email: 'ssr-member@example.test',
            username: 'SHOP2-SSR-1',
            created,
            subscription_expires_at: new Date(Date.parse(SALE_DATE) + 30 * DAY_MS).toISOString()
          }
        })
      )

      const html = await fetch('/premium/dashboard', { headers: { cookie: `pb_auth=${authCookie}` } }).then((res) =>
        res.text()
      )

      expect(html).not.toContain(created)
      expect(html).not.toContain('lifetime-offer-card')
    })
  })

  describe('dismissal', () => {
    it('hides on dismiss, persists across reloads for 14 days with 0 views, and returns after 14 days', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const nowMs = Date.parse(SALE_DATE)

      await openDashboard(page, {
        date: SALE_DATE,
        user: {
          created: pocketBaseTimestamp(nowMs - 14 * DAY_MS),
          subscription_expires_at: new Date(nowMs + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })

      const dismissButton = page.getByTestId('lifetime-offer-dismiss')
      expect(await dismissButton.getAttribute('type')).toBe('button')
      expect(await dismissButton.getAttribute('aria-label')).toBe('Dismiss Lifetime offer')

      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])

      await dismissButton.focus()
      await page.keyboard.press('Enter')

      expect(await card.count()).toBe(0)

      const storedUntil = await page.evaluate((key) => {
        // eslint-disable-next-line no-restricted-properties -- Playwright page evaluation inspects persisted storage
        return window.localStorage.getItem(key)
      }, DISMISSED_UNTIL_KEY)
      const dismissedUntil = Number(storedUntil)
      expect(Number.isFinite(dismissedUntil)).toBe(true)
      expect(dismissedUntil).toBeGreaterThanOrEqual(nowMs + 14 * DAY_MS)
      expect(dismissedUntil).toBeLessThan(nowMs + 14 * DAY_MS + 60_000)

      // Still hidden across reload before 14 days have elapsed, with 0 Lifetime Offer View events
      await page.clock.setSystemTime(new Date(dismissedUntil - 60 * 60 * 1000))
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByText('member+tag@example.test', { exact: true }).waitFor({ state: 'visible' })

      expect(await card.count()).toBe(0)
      expect(await readMatomoEvents(page)).toEqual([])

      // Shows again once 14 days have passed
      await page.clock.setSystemTime(new Date(dismissedUntil))
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByText('member+tag@example.test', { exact: true }).waitFor({ state: 'visible' })

      await card.waitFor({ state: 'visible' })
      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'full-price']])
      expect(problems).toEqual([])
    }, 60000)

    it('recovers gracefully from corrupted storage and falls back in memory when storage writes fail', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await openDashboard(page, {
        date: FULL_PRICE_DATE,
        storage: { [DISMISSED_UNTIL_KEY]: '{corrupted' },
        user: {
          subscription_expires_at: new Date(Date.parse(FULL_PRICE_DATE) + 30 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })

      await page.evaluate(() => {
        Storage.prototype.setItem = () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
      })

      await page.getByTestId('lifetime-offer-dismiss').click()
      expect(await card.count()).toBe(0)

      // In-memory dismissal survives SPA route navigation without re-showing or emitting a second view
      const eventsBeforeTrip = await readMatomoEvents(page)
      await pushRoute(page, '/premium')
      await page.getByText('member+tag@example.test', { exact: true }).waitFor({ state: 'hidden' })
      await pushRoute(page, '/premium/dashboard')
      await page.getByText('member+tag@example.test', { exact: true }).waitFor({ state: 'visible' })

      expect(await card.count()).toBe(0)
      expect(await readMatomoEvents(page)).toEqual(eventsBeforeTrip)
      expect(problems).toEqual([])
    }, 45000)

    it.each(['age', 'dismissal'] as const)(
      'shows the offer on an open dashboard once the %s deadline passes',
      async (mode) => {
        const page = await createTrackedPage()
        const problems = collectConsoleProblems(page)
        const nowMs = Date.parse(SALE_DATE)
        const deadline = nowMs + 60_000

        await openDashboard(page, {
          date: SALE_DATE,
          storage: mode === 'dismissal' ? { [DISMISSED_UNTIL_KEY]: String(deadline) } : undefined,
          user: {
            created:
              mode === 'age' ? new Date(deadline - 7 * DAY_MS).toISOString() : pocketBaseTimestamp(nowMs - 14 * DAY_MS),
            subscription_expires_at: new Date(nowMs + 30 * DAY_MS).toISOString(),
            billing_source: 'stripe_llc'
          }
        })

        const card = page.getByTestId('lifetime-offer-card')
        expect(await card.count()).toBe(0)
        expect(await readMatomoEvents(page)).toEqual([])

        await page.clock.runFor(65_000)
        await card.waitFor({ state: 'visible' })
        await expect
          .poll(() => readMatomoEvents(page))
          .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])
        expect(problems).toEqual([])
      },
      45000
    )

    it('ignores out-of-range dismissal epochs in storage and allows a fresh dismissal', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const nowMs = Date.parse(SALE_DATE)

      await openDashboard(page, {
        date: SALE_DATE,
        storage: { [DISMISSED_UNTIL_KEY]: '99999999999999999999' },
        user: {
          created: pocketBaseTimestamp(nowMs - 14 * DAY_MS),
          subscription_expires_at: new Date(nowMs + 42 * DAY_MS).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      await card.waitFor({ state: 'visible' })
      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])

      const afterCooldownMs = nowMs + 14 * DAY_MS + 1
      await page.clock.setSystemTime(new Date(afterCooldownMs))
      await page.reload({ waitUntil: 'networkidle' })
      await page.getByText('member+tag@example.test', { exact: true }).waitFor({ state: 'visible' })

      await card.waitFor({ state: 'visible' })
      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'full-price']])

      await page.getByTestId('lifetime-offer-dismiss').click()
      expect(await card.count()).toBe(0)

      const storedUntil = await page.evaluate((key) => {
        // eslint-disable-next-line no-restricted-properties -- Playwright page evaluation inspects persisted storage
        return window.localStorage.getItem(key)
      }, DISMISSED_UNTIL_KEY)
      const dismissedUntil = Number(storedUntil)
      expect(Number.isSafeInteger(dismissedUntil)).toBe(true)
      expect(dismissedUntil).toBeGreaterThanOrEqual(afterCooldownMs + 14 * DAY_MS)
      expect(dismissedUntil).toBeLessThan(afterCooldownMs + 14 * DAY_MS + 60_000)
      expect(problems).toEqual([])
    }, 60000)

    it('hides the offer if the subscription expires before the dismissal deadline', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const nowMs = Date.parse(SALE_DATE)

      await openDashboard(page, {
        date: SALE_DATE,
        storage: { [DISMISSED_UNTIL_KEY]: String(nowMs + 60_000) },
        user: {
          created: pocketBaseTimestamp(nowMs - 14 * DAY_MS),
          subscription_expires_at: new Date(nowMs + 30_000).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      await page.clock.runFor(65_000)
      expect(await page.getByTestId('lifetime-offer-card').count()).toBe(0)
      expect(await readMatomoEvents(page)).toEqual([])
      expect(problems).toEqual([])
    }, 45000)

    it('hides the offer on an open dashboard once the subscription expires', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const nowMs = Date.parse(SALE_DATE)

      await openDashboard(page, {
        date: SALE_DATE,
        storage: { [DISMISSED_UNTIL_KEY]: String(nowMs + 30_000) },
        user: {
          created: pocketBaseTimestamp(nowMs - 14 * DAY_MS),
          subscription_expires_at: new Date(nowMs + 45_000).toISOString(),
          billing_source: 'stripe_llc'
        }
      })

      const card = page.getByTestId('lifetime-offer-card')
      expect(await card.count()).toBe(0)

      await page.clock.runFor(35_000)
      await card.waitFor({ state: 'visible' })
      await expect
        .poll(() => readMatomoEvents(page))
        .toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])

      await page.clock.runFor(20_000)
      await card.waitFor({ state: 'hidden' })
      expect(await card.count()).toBe(0)
      expect(await readMatomoEvents(page)).toEqual([['trackEvent', 'Premium', 'Lifetime Offer View', 'new-year-2026']])
      expect(problems).toEqual([])
    }, 45000)

    it.each(['age', 'dismissal'] as const)(
      'keeps the offer hidden on an open dashboard after signing out in another tab before the %s deadline',
      async (mode) => {
        const owner = await createTrackedPage()
        const context = await owner.context().browser()!.newContext()
        try {
          const page = await context.newPage()
          const problems = collectConsoleProblems(page)
          const nowMs = Date.parse(SALE_DATE)
          const deadline = nowMs + 60_000
          const email = 'member+tag@example.test'
          const created =
            mode === 'age' ? new Date(deadline - 7 * DAY_MS).toISOString() : pocketBaseTimestamp(nowMs - 15 * DAY_MS)
          const expiresAt = new Date(nowMs + 30 * DAY_MS).toISOString()

          await openDashboard(page, {
            date: SALE_DATE,
            storage: mode === 'dismissal' ? { [DISMISSED_UNTIL_KEY]: String(deadline) } : undefined,
            user: {
              email,
              created,
              subscription_expires_at: expiresAt,
              billing_source: 'stripe_llc'
            }
          })

          const card = page.getByTestId('lifetime-offer-card')
          expect(await card.count()).toBe(0)
          expect(await readMatomoEvents(page)).toEqual([])

          const secondTab = await context.newPage()
          await secondTab.route('https://matomo.akbal.dev/**', (route) =>
            route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
          )
          await mockPocketBase(
            secondTab,
            createPocketBaseMockState({
              authRecord: {
                id: 'test-member-1',
                collectionName: 'users',
                verified: true,
                email,
                username: 'SHOP2-TEST-001',
                created,
                subscription_expires_at: expiresAt,
                billing_source: 'stripe_llc'
              }
            })
          )
          await secondTab.clock.install({ time: new Date(nowMs) })
          await secondTab.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
          await secondTab.getByText(email, { exact: true }).waitFor({ state: 'visible' })

          await secondTab.getByRole('button', { name: 'Sign out' }).click()
          await secondTab.waitForURL('**/premium/sign-in')
          await secondTab.close()

          await expect
            .poll(() =>
              page.evaluate(
                () =>
                  (
                    document.querySelector('#__nuxt') as unknown as {
                      __vue_app__: {
                        config: { globalProperties: { $pocketBase: { authStore: { isValid: boolean } } } }
                      }
                    }
                  ).__vue_app__.config.globalProperties.$pocketBase.authStore.isValid
              )
            )
            .toBe(false)

          await page.clock.runFor(65_000)

          expect(await card.count()).toBe(0)
          expect(await page.getByTestId('lifetime-offer-cta').count()).toBe(0)
          expect(await readMatomoEvents(page)).toEqual([])
          expect(problems).toEqual([])
        } finally {
          await context.close()
        }
      },
      60000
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
      ['de', '/de/premium/dashboard', 'Neujahrsangebot bis 3. Januar', '139,99 €', 'Lebenslang-Angebot ausblenden'],
      ['ru', '/ru/premium/dashboard', 'Новогодняя распродажа до 3 января', '€139,99', 'Скрыть пожизненное предложение']
    ])(
      'renders localized copy and non-overlapping dismiss button without horizontal overflow at 320px for %s',
      async (_code, path, saleText, price, dismissLabel) => {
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
        expect(await page.getByTestId('lifetime-offer-dismiss').getAttribute('aria-label')).toBe(dismissLabel)

        const layout = await page.evaluate(() => {
          const card = document.querySelector('[data-testid="lifetime-offer-card"]')?.getBoundingClientRect()
          const button = document.querySelector('[data-testid="lifetime-offer-dismiss"]')?.getBoundingClientRect()
          const badge = document.querySelector('[data-testid="lifetime-offer-badge"]')?.getBoundingClientRect()
          const heading = document.querySelector('#lifetime-offer-heading')?.getBoundingClientRect()
          const overlaps = (a: DOMRect, b: DOMRect) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            buttonWidth: button?.width ?? 0,
            buttonHeight: button?.height ?? 0,
            insideCard: Boolean(
              card &&
              button &&
              button.left >= card.left &&
              button.right <= card.right &&
              button.top >= card.top &&
              button.bottom <= card.bottom
            ),
            overlapsBadge: Boolean(button && badge && overlaps(button, badge)),
            overlapsHeading: Boolean(button && heading && overlaps(button, heading))
          }
        })
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
        expect(layout.buttonWidth).toBeGreaterThanOrEqual(44)
        expect(layout.buttonHeight).toBeGreaterThanOrEqual(44)
        expect(layout.insideCard).toBe(true)
        expect(layout.overlapsBadge).toBe(false)
        expect(layout.overlapsHeading).toBe(false)
      },
      45000
    )
  })
})

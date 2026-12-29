import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultLocale, locales, type LocaleCode } from '../../config/i18n'
import { signInAsPremiumUser } from '../pocketbase-mock'
import {
  collectConsoleProblems,
  seedLocalStorage,
  defaultSetupConfig,
  pushRoute,
  type TrackedPage,
  useTrackedPageFactory
} from '../helper'

// Exact origin/main strings for pages.premium.landingPage.planYearlyDescription
const expectedYearlyDescriptions: Record<LocaleCode, string> = {
  en: 'Billed as €59.64; Save 4 months',
  ru: 'Оплата €59,64; Экономия 4 месяца',
  es: 'Pago anual de €59,64; Ahorra 4 meses',
  ja: '年額€59.64のお支払い；4ヶ月分お得',
  pt: 'Cobrado como €59.64; Economize 4 meses',
  de: 'Abgerechnet als 59,64 €; spare 4 Monate',
  fr: 'Facturé 59,64 € ; économise 4 mois',
  zh: '售价 59.64 欧元；节省 4 个月',
  ko: '€59.64로 청구됨; 4개월 절약',
  id: 'Ditagih sebesar €59,64; Hemat 4 bulan',
  tr: '59,64 € olarak faturalandırıldı; 4 ay tasarruf edin',
  it: 'Fatturato come € 59,64; Risparmia 4 mesi',
  vi: 'Được thanh toán là €59,64; Tiết kiệm 4 tháng'
}

const yearlyHeadings = Object.fromEntries(
  locales.map(({ code }) => {
    const messages = JSON.parse(readFileSync(new URL(`../../i18n/locales/${code}.json`, import.meta.url), 'utf8')) as {
      common: { yearly: string }
    }
    return [code, messages.common.yearly]
  })
) as Record<LocaleCode, string>

const sellApp = 'https://refinedsoft.sell.app/product'
const ghostShop = 'https://www.refinedsoft.com'
const signup = '#/portal/signup/6881f5fb9c83c40001487e13'
const cardOnlyPromoNote = 'Sale price applies to card payment only'
const cryptoDiscountBadge = '20% OFF'

// The Ghost shop reads the parameters only when they stand before the `#`
const planCardQuery = (version: string) =>
  `?utm_source=premium-page&utm_medium=plan-card&utm_campaign=PremiumLandingV2&utm_content=${version}`
const signupLink = (version: string, plan: string) =>
  `${ghostShop}/shop-premium-features-discord-role/${planCardQuery(version)}${signup}/${plan}`
const offerLink = (version: string, offer: string) => `${ghostShop}/${planCardQuery(version)}#/portal/offers/${offer}`
const bannerLink = (sale: string, offer: string, version: 'old' | 'new') =>
  `${ghostShop}/?utm_source=sale-banner&utm_medium=banner&utm_campaign=${sale}&utm_content=${version}#/portal/offers/${offer}`

// The browser clock is faked and /premium is reached client-side, so the server's date does not matter
async function openPremium(page: TrackedPage, date: string, variant: string) {
  await page.route('https://matomo.akbal.dev/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
  )
  await page.clock.install({ time: new Date(date) })
  await page.goto(url('/settings'))
  // Navigating before hydration ends remounts the next page, which closes its dialog
  await page.waitForFunction(() => {
    const root = document.querySelector('#__nuxt') as { __vue_app__?: { $nuxt: { isHydrating: boolean } } } | null
    return root?.__vue_app__?.$nuxt.isHydrating === false
  })
  await page.evaluate((value) => {
    const root = document.querySelector('#__nuxt') as unknown as {
      __vue_app__: { $nuxt: { payload: { state: Record<string, string> } } }
    }
    root.__vue_app__.$nuxt.payload.state['$spremium-landing-variation'] = value
  }, variant)
  await pushRoute(page, '/premium')
  await page.waitForLoadState('networkidle')
}

async function readPlan(page: TrackedPage, name: string) {
  const card = page.getByRole('heading', { name, exact: true }).locator('xpath=ancestor::*[.//button][1]')
  const text = (await card.innerText()).replace(/\s+/g, ' ')

  await card.getByRole('button').click()
  const dialog = page.getByRole('dialog')
  const links = dialog.locator('a')
  await links.nth(1).waitFor()

  const dialogText = (await dialog.innerText()).replace(/\s+/g, ' ')
  const cryptoSection = dialog
    .getByRole('heading', { name: 'Cryptocurrency', exact: true })
    .locator('xpath=ancestor::*[.//a][1]')
  const cryptoText = (await cryptoSection.innerText()).replace(/\s+/g, ' ')
  const hrefs = await links.evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')))

  await dialog.getByRole('button', { name: 'Close' }).click()
  await dialog.waitFor({ state: 'hidden' })

  return { text, dialogText, cryptoText, links: hrefs }
}

async function readYearlyDescription(page: TrackedPage, code: LocaleCode) {
  const heading = page.getByRole('heading', { name: yearlyHeadings[code], exact: true })
  if ((await heading.count()) === 0) return null

  return ((await heading.locator('xpath=following-sibling::p[1]').textContent()) ?? '').trim()
}

describe('Premium plans during a promotion', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  // /premium is prerendered with the build date's prices, and one of these dates is always across a boundary from it
  it.each([
    ['2026-12-10T12:00:00Z', ['€12.99 €7', '€12.99 €4.97', '€699.99 €199.99']],
    ['2026-12-20T12:00:00Z', ['€7 €4.90', '€4.97 €3.50', '€199.99 €139.99']]
  ])(
    'hydrates a direct load without errors on %s',
    async (date, expectedPrices) => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.clock.install({ time: new Date(date) })
      await page.goto(url('/premium'))
      await page.waitForLoadState('networkidle')

      // A faked past date makes the analytics cookie expire at once, which the browser logs
      expect(problems.filter((problem) => !problem.includes('error setting cookie'))).toEqual([])
      for (const prices of expectedPrices) {
        await expect.poll(async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')).toContain(prices)
      }
    },
    60000
  )

  it('drops the sale price and coupon when the promotion ends while the page is open', async () => {
    const page = await createTrackedPage()
    await openPremium(page, '2027-01-03T23:58:00Z', 'original')

    expect((await readPlan(page, '30 days access')).links[0]).toBe(`${sellApp}/premium-30-days-access?coupon=NEW-YEAR`)

    await page.clock.runFor('05:00')

    const month = await readPlan(page, '30 days access')
    expect(month.text).not.toContain('€9.09')
    expect(month.text).toContain('€12.99')
    expect(month.links[0]).toBe(`${sellApp}/premium-30-days-access`)
  }, 60000)

  describe.each(['original', 'OfferFirst', 'VisualFirst'])('%s landing', (variant) => {
    it('shows the sale price, card-only note, and discounted checkout links', async () => {
      const page = await createTrackedPage()
      await openPremium(page, '2026-12-20T12:00:00Z', variant)

      const monthly = await readPlan(page, 'Monthly')
      expect(monthly.text).toContain('Save 30%')
      expect(monthly.text).toContain('€7 €4.90')
      expect(monthly.links).toEqual([
        offerLink(variant, '6b0123ff08f0340001fabb13'),
        `${sellApp}/premium-monthly-crypto?payment_method=XMR`
      ])
      expect(monthly.cryptoText).not.toContain(cryptoDiscountBadge)
      expect(monthly.cryptoText).toContain(cardOnlyPromoNote)
      if (variant !== 'original') {
        expect(monthly.dialogText).toContain('€4.90')
      }

      const month = await readPlan(page, '30 days access')
      expect(month.text).toContain('Save 30%')
      expect(month.text).toContain('€12.99 €9.09')
      expect(month.links).toEqual([
        `${sellApp}/premium-30-days-access?coupon=CHRISTMAS`,
        `${sellApp}/premium-30-days-access?payment_method=XMR&coupon=CHRISTMAS`
      ])
      expect(month.cryptoText).toContain(cryptoDiscountBadge)
      expect(month.cryptoText).not.toContain(cardOnlyPromoNote)

      const yearly = await readPlan(page, 'Yearly')
      expect(yearly.text).toContain('Save 30%')
      expect(yearly.text).toContain('€4.97 €3.50')
      expect(yearly.text).toContain('41.99')
      expect(yearly.text).not.toContain('59.64')
      expect(yearly.links).toEqual([
        offerLink(variant, '6b0123ff08f0340001fabb15'),
        `${sellApp}/premium-yearly-crypto?payment_method=XMR`
      ])
      expect(yearly.cryptoText).not.toContain(cryptoDiscountBadge)
      expect(yearly.cryptoText).toContain(cardOnlyPromoNote)
      if (variant !== 'original') {
        expect(yearly.dialogText).toContain('€41.99')
        expect(yearly.dialogText).not.toContain('59.64')
      }

      const lifetime = await readPlan(page, 'Lifetime')
      expect(lifetime.text).toContain('Save 30%')
      expect(lifetime.text).toContain('€199.99 €139.99')
      expect(lifetime.links).toEqual([
        `${sellApp}/premium-lifetime?coupon=CHRISTMAS`,
        `${sellApp}/premium-lifetime?payment_method=XMR&coupon=CHRISTMAS`
      ])
      expect(lifetime.cryptoText).toContain(cryptoDiscountBadge)
      expect(lifetime.cryptoText).not.toContain(cardOnlyPromoNote)
    }, 60000)

    it('tags the sale banner links and counts each checkout click', async () => {
      const page = await createTrackedPage()
      await page
        .context()
        .route(/^https:\/\/(www\.refinedsoft\.com|refinedsoft\.sell\.app)\//, (route) =>
          route.fulfill({ status: 200, contentType: 'text/html', body: '' })
        )
      await openPremium(page, '2026-12-20T12:00:00Z', variant)

      const banner = page.locator('a[href*="/portal/offers/"]')
      await banner.nth(1).waitFor()
      expect(await banner.evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')))).toEqual([
        bannerLink('christmas-2026', '6b0123ff08f0340001fabb13', 'new'),
        bannerLink('christmas-2026', '6b0123ff08f0340001fabb15', 'new')
      ])

      for (const plan of ['Monthly', 'Lifetime']) {
        await page
          .getByRole('heading', { name: plan, exact: true })
          .locator('xpath=ancestor::*[.//button][1]')
          .getByRole('button')
          .click()
        const dialog = page.getByRole('dialog')
        await dialog.locator('a').nth(1).waitFor()

        const links = await dialog.locator('a').all()
        for (const link of links) {
          const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])
          await tab.close()
        }

        if (plan === 'Monthly') {
          const [middleTab] = await Promise.all([
            page.context().waitForEvent('page'),
            links[0]!.click({ button: 'middle' })
          ])
          await middleTab.close()
          await links[0]!.click({ button: 'right' })
        }

        await dialog.getByRole('button', { name: 'Close' }).click()
        await dialog.waitFor({ state: 'hidden' })
      }

      const events = await page.evaluate(() => (window as unknown as { _paq: unknown[][] })._paq)
      expect(events.filter((event) => event[2] === 'Checkout Click')).toEqual(
        ['monthly:creditCard', 'monthly:crypto', 'monthly:creditCard', 'lifetime:creditCard', 'lifetime:crypto'].map(
          (click) => ['trackEvent', 'Premium', 'Checkout Click', `${variant}:${click}`]
        )
      )
    }, 60000)

    it('keeps normal prices and regular checkout links outside a promotion', async () => {
      const page = await createTrackedPage()
      await openPremium(page, '2026-12-10T12:00:00Z', variant)

      const monthly = await readPlan(page, 'Monthly')
      expect(monthly.text).toContain('Save 46%')
      expect(monthly.text).toContain('€12.99 €7')
      expect(monthly.links).toEqual([
        signupLink(variant, 'monthly'),
        `${sellApp}/premium-monthly-crypto?payment_method=XMR`
      ])
      expect(monthly.cryptoText).toContain(cryptoDiscountBadge)
      expect(monthly.cryptoText).not.toContain(cardOnlyPromoNote)
      if (variant !== 'original') {
        expect(monthly.dialogText).toContain('€7')
      }

      const month = await readPlan(page, '30 days access')
      expect(month.text).not.toContain('Save')
      expect(month.text).toContain('€12.99')
      expect(month.links).toEqual([
        `${sellApp}/premium-30-days-access`,
        `${sellApp}/premium-30-days-access?payment_method=XMR`
      ])
      expect(month.cryptoText).toContain(cryptoDiscountBadge)
      expect(month.cryptoText).not.toContain(cardOnlyPromoNote)

      const yearly = await readPlan(page, 'Yearly')
      expect(yearly.text).toContain('Save 62%')
      expect(yearly.text).toContain('€12.99 €4.97')
      expect(yearly.text).toContain('Billed as €59.64; Save 4 months')
      expect(yearly.links).toEqual([
        signupLink(variant, 'yearly'),
        `${sellApp}/premium-yearly-crypto?payment_method=XMR`
      ])
      expect(yearly.cryptoText).toContain(cryptoDiscountBadge)
      expect(yearly.cryptoText).not.toContain(cardOnlyPromoNote)
      if (variant !== 'original') {
        expect(yearly.dialogText).toContain('€59.64')
        expect(yearly.dialogText).toContain('Billed as €59.64; Save 4 months')
      }

      const lifetime = await readPlan(page, 'Lifetime')
      expect(lifetime.text).toContain('Save 71%')
      expect(lifetime.text).toContain('€699.99 €199.99')
      expect(lifetime.links).toEqual([`${sellApp}/premium-lifetime`, `${sellApp}/premium-lifetime?payment_method=XMR`])
      expect(lifetime.cryptoText).toContain(cryptoDiscountBadge)
      expect(lifetime.cryptoText).not.toContain(cardOnlyPromoNote)
    }, 60000)

    it('keeps the yearly description identical to origin/main across every locale outside a promotion', async () => {
      const page = await createTrackedPage()
      await openPremium(page, '2026-12-10T12:00:00Z', variant)

      for (const { code } of locales) {
        await pushRoute(page, code === defaultLocale ? '/premium' : `/${code}/premium`)
        await expect.poll(() => readYearlyDescription(page, code)).toBe(expectedYearlyDescriptions[code])
      }
    }, 60000)

    it('formats the yearly description with the locale decimal separator during Christmas', async () => {
      const page = await createTrackedPage()
      await openPremium(page, '2026-12-20T12:00:00Z', variant)

      for (const [code, expected] of [
        ['de', 'Abgerechnet als 41,99 €; spare 4 Monate'],
        ['es', 'Pago anual de €41,99; Ahorra 4 meses']
      ] as const) {
        await pushRoute(page, `/${code}/premium`)
        await expect.poll(() => readYearlyDescription(page, code)).toBe(expected)
      }
    }, 60000)
  })

  const banner = (page: TrackedPage) => page.getByTestId('sale-banner')

  const bannerText = async (page: TrackedPage) => (await banner(page).innerText()).replace(/\s+/g, ' ')

  /** Home page, reached client-side for the same reason as /premium */
  async function openHome(page: TrackedPage, date: string) {
    await openPremium(page, date, 'original')
    await pushRoute(page, '/')
    await banner(page).waitFor()
  }

  const versionKey = 'sale-banner-version'
  const bannerEvents = (page: TrackedPage) =>
    page.evaluate(() =>
      ((window as unknown as { _paq?: string[][] })._paq ?? [])
        .filter(([method, , action]) => method === 'trackEvent' && action?.startsWith('Banner'))
        .map((event) => event.slice(2))
    )

  describe('Sale banner', () => {
    const createPageWithoutVersion = useTrackedPageFactory()

    async function createTrackedPage(path?: string, options?: Parameters<typeof createPageWithoutVersion>[1]) {
      const page = await createPageWithoutVersion(path, options)
      await seedLocalStorage(page, { [versionKey]: 'new' })
      return page
    }

    it.each([
      [
        '2026-12-28T12:00:00Z',
        'new-year-2026',
        ['6b01240008f0340001fabb17', '6b01240108f0340001fabb19'],
        '30% OFF',
        ['€7 New price €4.90', '€4.97 New price €3.50', '€12.99 New price €9.09', '€199.99 New price €139.99'],
        ['New Year sale', '€41.99 today, renews', 'Save €60, pay once']
      ],
      [
        '2026-11-27T12:00:00Z',
        'black-friday-2026',
        ['6983feb0b685ef00018f719b', '6983fed2b685ef00018f719d'],
        '50% OFF',
        ['€7 New price €3.50', '€4.97 New price €2.50', '€12.99 New price €6.49', '€199.99 New price €99.99'],
        ['Black Friday Sale', '€29.99 today, renews', 'Save €100, pay once']
      ]
    ])(
      'sells every plan on %s with the prices and tagged banner links',
      async (date, saleId, ghostOffers, discount, prices, texts) => {
        const page = await createTrackedPage()
        await openPremium(page, date, 'original')
        await banner(page).waitFor()

        const rows = banner(page).locator('a[data-plan]')
        expect(await rows.evaluateAll((links) => links.map((link) => link.getAttribute('data-plan')))).toEqual([
          'monthly',
          'yearly',
          '30days',
          'lifetime'
        ])

        const text = await bannerText(page)
        for (const expected of [discount, 'every Premium plan', ...texts]) expect(text).toContain(expected)

        const plans = ['Monthly', 'Yearly', '30 days access', 'Lifetime']
        for (const [index, name] of plans.entries()) {
          const card = await readPlan(page, name)
          const [, oldPrice, newPrice] = /(€\S+) New price (€\S+)/.exec(prices[index]!)!
          const row = rows.nth(index)

          expect((await row.innerText()).replace(/\s+/g, ' ')).toContain(`${oldPrice} New price ${newPrice}`)
          expect(card.text).toContain(`${oldPrice} ${newPrice}`)
          const offerId = ghostOffers[index]
          expect(await row.getAttribute('href')).toBe(offerId ? bannerLink(saleId, offerId, 'new') : card.links[0])
          expect(await row.getAttribute('target')).toBe('_blank')
          expect(await row.getAttribute('rel')).toBe('nofollow noopener noreferrer')
        }
      },
      60000
    )

    describe.each([
      ['Europe/London', '3 January, 23:59'],
      ['Asia/Bangkok', '4 January, 06:59'],
      ['America/Los_Angeles', '3 January, 15:59']
    ])('in %s', (timezoneId, end) => {
      it.each([
        ['2026-12-20T12:00:00Z', 'Christmas sale', `14 days left ends ${end}`],
        ['2026-12-28T12:00:00Z', 'New Year sale', `6 days left ends ${end}`],
        ['2027-01-01T12:00:00Z', 'New Year sale', `2 days left ends ${end}`],
        ['2027-01-02T12:00:00Z', 'New Year sale', `1 day left ends ${end}`],
        ['2027-01-03T18:30:00Z', 'New Year sale', 'Last day 5 hours 29 min']
      ])(
        'counts the time left in UTC and names the end in local time on %s',
        async (date, name, expected) => {
          const page = await createTrackedPage(undefined, { timezoneId })
          await openHome(page, date)

          const text = await bannerText(page)
          expect(text).toContain(name)
          expect(text).toContain(expected)
          expect(text).toContain('Full price after that')
        },
        60000
      )
    })

    it('turns into the timer at UTC midnight and leaves when it reaches zero', async () => {
      const page = await createTrackedPage()
      await openHome(page, '2027-01-02T23:59:00Z')
      expect(await bannerText(page)).toContain('1 day left')

      await page.clock.runFor('01:30')
      expect(await bannerText(page)).toContain('Last day')

      // Jumps to seconds before the end, then lets the timer run out
      await page.clock.fastForward('23:59:00')
      await page.clock.runFor('00:35')
      await banner(page).waitFor({ state: 'detached', timeout: 2000 })
    }, 60000)

    it('leaves at once when the clock jumps past the end after sleep on the last day', async () => {
      const page = await createTrackedPage()
      await openHome(page, '2027-01-03T20:00:00Z')
      expect(await bannerText(page)).toContain('Last day')

      await page.clock.setSystemTime(new Date('2027-01-04T06:00:00Z'))
      await page.clock.runFor(2000)
      await banner(page).waitFor({ state: 'detached', timeout: 2000 })
    }, 60000)

    it('keeps a constant height in Russian at 360 px when hour plural forms change', async () => {
      const page = await createTrackedPage(undefined, { viewport: { width: 360, height: 844 } })
      await page.clock.install({ time: new Date('2027-01-03T01:59:58Z') })
      await page.goto(url('/ru'))
      await banner(page).waitFor()

      const measure = () =>
        banner(page).evaluate((el) => {
          const monthly = el.querySelector('a[data-plan="monthly"]')!
          return {
            height: el.offsetHeight,
            monthlyTop: Math.round(monthly.getBoundingClientRect().top - el.getBoundingClientRect().top)
          }
        })

      const samples: Array<{ height: number; monthlyTop: number }> = []
      for (const time of ['2027-01-03T01:59:58Z', '2027-01-03T21:59:58Z']) {
        await page.clock.setSystemTime(new Date(time))
        for (let tick = 0; tick < 5; tick++) {
          await page.clock.runFor(1000)
          samples.push(await measure())
        }
      }

      expect(new Set(samples.map((sample) => `${sample.height}:${sample.monthlyTop}`)).size).toBe(1)
    }, 60000)

    it.each(['2026-12-10T12:00:00Z', '2027-01-04T00:00:30Z'])(
      'is absent outside a sale (%s)',
      async (date) => {
        const page = await createTrackedPage()
        await openPremium(page, date, 'original')

        expect(await banner(page).count()).toBe(0)
      },
      60000
    )

    it('sends one event per click, from the first interaction on, and stays closed for the session', async () => {
      const page = await createTrackedPage()
      await page.context().route(/refinedsoft|matomo\.akbal\.dev/, (route) => route.fulfill({ status: 200, body: '' }))
      await page.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
      // Loaded directly and untouched, so Matomo is not there yet
      await page.goto(url('/'))
      await banner(page).waitFor()

      for (const plan of ['monthly', 'yearly', '30days', 'lifetime']) {
        await banner(page).locator(`a[data-plan="${plan}"]`).click()
      }
      await banner(page).getByRole('link', { name: 'Compare plans' }).click()
      await page.waitForURL(/\/premium#pricing$/)
      // The home banner stays attached until the Premium page has rendered its own
      await page.locator('#pricing').getByTestId('sale-banner').waitFor()
      expect(await banner(page).getByRole('link', { name: 'Compare plans' }).count()).toBe(0)
      await banner(page).getByRole('button', { name: 'Close promotional banner' }).click()
      await banner(page).waitFor({ state: 'detached' })

      expect(await bannerEvents(page)).toEqual([
        ['Banner View', 'new'],
        ['Banner Plan Click', 'new:monthly'],
        ['Banner Plan Click', 'new:yearly'],
        ['Banner Plan Click', 'new:30days'],
        ['Banner Plan Click', 'new:lifetime'],
        ['Banner Compare Click', 'new'],
        ['Banner Close', 'new']
      ])

      await pushRoute(page, '/')
      await page.waitForLoadState('networkidle')
      expect(await banner(page).count()).toBe(0)
    }, 60000)

    it('is hidden from Premium users', async () => {
      const page = await createTrackedPage()
      await page.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
      await signInAsPremiumUser(page)
      await page.goto(url('/'))
      await page.waitForLoadState('networkidle')

      expect(await banner(page).count()).toBe(0)
    }, 60000)

    it.each([
      ['no-preference', 8],
      ['reduce', 0]
    ] as const)(
      'animates the four old prices and buttons only with motion allowed (%s)',
      async (reducedMotion, animations) => {
        const page = await createTrackedPage()
        await page.emulateMedia({ reducedMotion })
        await openHome(page, '2026-12-28T12:00:00Z')
        await banner(page).scrollIntoViewIfNeeded()
        await page.waitForFunction(() => document.querySelector('[data-testid="sale-banner"].is-seen'))

        const names = await banner(page)
          .locator('a[data-plan]')
          .evaluateAll((rows) =>
            rows.flatMap((row) => [
              getComputedStyle(row.querySelector('del')!, '::after').animationName,
              getComputedStyle(row.querySelector('.price')!).animationName
            ])
          )
        // Scoped styles suffix the keyframe names
        expect(names.filter((name) => /^(strike|pop)/.test(name)).length).toBe(animations)
      },
      60000
    )

    describe('split test of the New Year 2026/27 sale', () => {
      const oldBanner = (page: TrackedPage) => page.getByTestId('sale-banner-old')

      it('keeps the previous banner for the "old" half, with its own events', async () => {
        const page = await createPageWithoutVersion()
        await seedLocalStorage(page, { [versionKey]: 'old' })
        let matomoRequests = 0
        await page.context().route(/matomo\.akbal\.dev/, (route) => {
          matomoRequests++
          return route.fulfill({ status: 200, body: '' })
        })
        await page.context().route(/refinedsoft/, (route) => route.fulfill({ status: 200, body: '' }))
        await page.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
        await page.goto(url('/'))
        await oldBanner(page).scrollIntoViewIfNeeded()
        await expect.poll(() => bannerEvents(page)).toEqual([['Banner View', 'old']])
        // Seeing the banner does not load Matomo
        expect(matomoRequests).toBe(0)

        const text = (await oldBanner(page).innerText()).replace(/\s+/g, ' ')
        for (const expected of ['30% OFF', 'Browse Ad-free & Save Posts', 'Ends in 6d', 'Get Premium']) {
          expect(text).toContain(expected)
        }

        const monthlyLink = oldBanner(page).getByRole('link', { name: /Monthly/ })
        const yearlyLink = oldBanner(page).getByRole('link', { name: /Yearly/ })
        expect(await monthlyLink.getAttribute('href')).toBe(
          bannerLink('new-year-2026', '6b01240008f0340001fabb17', 'old')
        )
        expect(await yearlyLink.getAttribute('href')).toBe(
          bannerLink('new-year-2026', '6b01240108f0340001fabb19', 'old')
        )

        await monthlyLink.click()
        await yearlyLink.click()
        await oldBanner(page).getByRole('link', { name: 'Get Premium' }).click()
        await page.waitForURL(/\/premium#pricing$/)
        await page.locator('#pricing').getByTestId('sale-banner-old').scrollIntoViewIfNeeded()
        await oldBanner(page).getByRole('button', { name: 'Close promotional banner' }).click()
        await oldBanner(page).waitFor({ state: 'detached' })

        expect(await bannerEvents(page)).toEqual([
          ['Banner View', 'old'],
          ['Banner Plan Click', 'old:monthly'],
          ['Banner Plan Click', 'old:yearly'],
          ['Banner Compare Click', 'old'],
          ['Banner Close', 'old']
        ])
        expect(await banner(page).count()).toBe(0)
      }, 60000)

      it('remembers the version it drew across pages and visits', async () => {
        const page = await createPageWithoutVersion()
        await page.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
        await page.goto(url('/'))
        const either = page.locator('[data-testid^="sale-banner"]')
        await either.waitFor()
        const drawn = await either.getAttribute('data-testid')

        for (const path of ['/', '/premium']) {
          await page.goto(url(path))
          await either.waitFor()
          expect(await either.getAttribute('data-testid')).toBe(drawn)
        }
      }, 60000)

      it('gives everybody the new banner in other sales', async () => {
        const page = await createPageWithoutVersion()
        await seedLocalStorage(page, { [versionKey]: 'old' })
        await openHome(page, '2027-02-12T12:00:00Z')

        expect(await oldBanner(page).count()).toBe(0)
      }, 60000)

      it('holds the drawn version for the page load when browser storage is blocked', async () => {
        const blockStorage = () => {
          for (const key of ['localStorage', 'sessionStorage'] as const) {
            Object.defineProperty(window, key, {
              configurable: true,
              get() {
                throw new DOMException('Access is denied for this document.', 'SecurityError')
              }
            })
          }
        }

        const page = await createPageWithoutVersion()
        await page.addInitScript(blockStorage)
        await page.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
        await page.goto(url('/premium'))
        const either = page.locator('[data-testid^="sale-banner"]')
        await either.waitFor()
        const drawn = await either.getAttribute('data-testid')

        await pushRoute(page, '/dmca')
        await pushRoute(page, '/premium')
        await either.waitFor()
        expect(await either.getAttribute('data-testid')).toBe(drawn)

        await either.getByRole('button', { name: 'Close promotional banner' }).click()
        await either.waitFor({ state: 'detached' })
        await pushRoute(page, '/dmca')
        await pushRoute(page, '/premium')
        await page.waitForLoadState('networkidle')
        expect(await either.count()).toBe(0)

        const valentinesPage = await createPageWithoutVersion()
        await valentinesPage.addInitScript(blockStorage)
        await valentinesPage.clock.install({ time: new Date('2027-02-12T12:00:00Z') })
        await valentinesPage.goto(url('/premium'))
        await banner(valentinesPage).waitFor()
        expect(await oldBanner(valentinesPage).count()).toBe(0)

        // When storage exists but refuses reads and writes, home and Premium keep the same draw
        const deniedPage = await createPageWithoutVersion()
        await deniedPage.addInitScript(() => {
          Storage.prototype.getItem = () => {
            throw new DOMException('Access is denied for this document.', 'SecurityError')
          }
          Storage.prototype.setItem = () => {
            throw new DOMException('Quota exceeded.', 'QuotaExceededError')
          }
        })
        await deniedPage.clock.install({ time: new Date('2026-12-28T12:00:00Z') })
        await deniedPage.goto(url('/'))
        const deniedBanner = deniedPage.locator('[data-testid^="sale-banner"]')
        await deniedBanner.waitFor()
        const homeDrawn = await deniedBanner.getAttribute('data-testid')
        await pushRoute(deniedPage, '/premium')
        await deniedBanner.waitFor()
        expect(await deniedBanner.getAttribute('data-testid')).toBe(homeDrawn)
      }, 60000)
    })
  })
})

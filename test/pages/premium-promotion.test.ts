import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultLocale, locales, type LocaleCode } from '../../config/i18n'
import {
  collectConsoleProblems,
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
const bannerLink = (sale: string, offer: string) =>
  `${ghostShop}/?utm_source=sale-banner&utm_medium=banner&utm_campaign=${sale}&utm_content=old#/portal/offers/${offer}`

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
        bannerLink('christmas-2026', '6b0123ff08f0340001fabb13'),
        bannerLink('christmas-2026', '6b0123ff08f0340001fabb15')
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
})

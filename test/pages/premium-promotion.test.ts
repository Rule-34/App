import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import {
  collectConsoleProblems,
  defaultSetupConfig,
  pushRoute,
  type TrackedPage,
  useTrackedPageFactory
} from '../helper'

const sellApp = 'https://refinedsoft.sell.app/product'

// The browser clock is faked and /premium is reached client-side, so the server's date does not matter
async function openPremium(page: TrackedPage, date: string, variant: string) {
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

// One page per plan: the dialog stays open, so the next plan needs a fresh page
async function readPlan(page: TrackedPage, name: string) {
  const card = page.getByRole('heading', { name, exact: true }).locator('xpath=ancestor::*[.//button][1]')
  const text = (await card.innerText()).replace(/\s+/g, ' ')

  await card.getByRole('button').click()
  const links = page.getByRole('dialog').locator('a')
  await links.nth(1).waitFor()

  return { text, links: await links.evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href'))) }
}

describe('Premium one-time plans during a promotion', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  // /premium is prerendered with the build date's prices, and one of these dates is always across a boundary from it
  it.each([
    ['2026-12-10T12:00:00Z', '€699.99 €199.99'],
    ['2026-12-20T12:00:00Z', '€199.99 €139.99']
  ])(
    'hydrates a direct load without errors on %s',
    async (date, prices) => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.clock.install({ time: new Date(date) })
      await page.goto(url('/premium'))
      await page.waitForLoadState('networkidle')

      // A faked past date makes the analytics cookie expire at once, which the browser logs
      expect(problems.filter((problem) => !problem.includes('error setting cookie'))).toEqual([])
      await expect.poll(async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')).toContain(prices)
    },
    60000
  )

  describe.each(['original', 'OfferFirst'])('%s landing', (variant) => {
    it('shows the sale price and adds the coupon to both SellApp links', async () => {
      const plan = async (name: string) => {
        const page = await createTrackedPage()
        await openPremium(page, '2026-12-20T12:00:00Z', variant)
        return readPlan(page, name)
      }

      const month = await plan('30 days access')
      expect(month.text).toContain('Save 30%')
      expect(month.text).toContain('€12.99 €9.09')
      expect(month.links).toEqual([
        `${sellApp}/premium-30-days-access?coupon=CHRISTMAS`,
        `${sellApp}/premium-30-days-access?payment_method=XMR&coupon=CHRISTMAS`
      ])

      const lifetime = await plan('Lifetime')
      expect(lifetime.text).toContain('Save 30%')
      expect(lifetime.text).toContain('€199.99 €139.99')
      expect(lifetime.links).toEqual([
        `${sellApp}/premium-lifetime?coupon=CHRISTMAS`,
        `${sellApp}/premium-lifetime?payment_method=XMR&coupon=CHRISTMAS`
      ])
    }, 60000)

    it('keeps normal prices and plain links outside a promotion', async () => {
      const plan = async (name: string) => {
        const page = await createTrackedPage()
        await openPremium(page, '2026-12-10T12:00:00Z', variant)
        return readPlan(page, name)
      }

      const month = await plan('30 days access')
      expect(month.text).not.toContain('Save')
      expect(month.text).toContain('€12.99')
      expect(month.links).toEqual([
        `${sellApp}/premium-30-days-access`,
        `${sellApp}/premium-30-days-access?payment_method=XMR`
      ])

      const lifetime = await plan('Lifetime')
      expect(lifetime.text).toContain('Save 71%')
      expect(lifetime.text).toContain('€699.99 €199.99')
      expect(lifetime.links).toEqual([`${sellApp}/premium-lifetime`, `${sellApp}/premium-lifetime?payment_method=XMR`])
    }, 60000)
  })
})

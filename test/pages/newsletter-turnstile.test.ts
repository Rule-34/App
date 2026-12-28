import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory } from '../helper'
import { email, fakeMailTool, signedUp, signUpOnHomePage } from '../newsletter-helper'

const turnstileScript = 'https://challenges.cloudflare.com/**'

const fakeTurnstile = `window.turnstile = {
  render: (container, options) => (setTimeout(() => options.callback('test-token'), 50), 'widget'),
  reset: () => {}
}`

describe('Newsletter sign-up with a Turnstile key', async () => {
  await setup({
    ...defaultSetupConfig,
    env: { ...defaultSetupConfig.env, NUXT_PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key' }
  })

  const createTrackedPage = useTrackedPageFactory()

  async function openHomePage(turnstile: 'works' | 'blocked' | 'hangs') {
    const page = await createTrackedPage()
    const signUps = await fakeMailTool(page)
    const requests: string[] = []

    await page.context().route(turnstileScript, async (route) => {
      requests.push(route.request().url())
      if (turnstile === 'blocked') return route.abort()
      if (turnstile === 'works') return route.fulfill({ contentType: 'text/javascript', body: fakeTurnstile })
      // 'hangs': never answered
    })

    return { page, signUps, requests }
  }

  it('loads the script only when the email field is touched, and sends its answer', async () => {
    const { page, signUps, requests } = await openHomePage('works')
    await page.goto(url('/'), { waitUntil: 'networkidle' })
    expect(requests).toEqual([])

    await page.locator('#newsletter input[type="email"]').fill(email)
    await page.locator('input[name="cf-turnstile-response"]').waitFor({ state: 'attached' })
    await Promise.all([page.context().waitForEvent('page'), page.locator('#newsletter button').click()])

    await expect.poll(() => signUps.length).toBe(1)
    expect(signUps[0]!.get('cf-turnstile-response')).toBe('test-token')
  }, 60000)

  it.each(['blocked', 'hangs'] as const)(
    'still sends in a new tab without the answer when the script %s',
    async (failure) => {
      const { page, signUps } = await openHomePage(failure)

      const startedAt = Date.now()
      const tab = await signUpOnHomePage(page, '/')
      await tab.getByText(email).waitFor()

      expect(Date.now() - startedAt).toBeLessThan(20000)
      expect(signUps).toHaveLength(1)
      expect(signUps[0]!.has('cf-turnstile-response')).toBe(false)
      expect(page.url()).toBe(url('/'))
      expect(page.context().pages()).toHaveLength(2)
    },
    60000
  )

  it('sends the answer with "Send it again"', async () => {
    const { page, signUps } = await openHomePage('works')
    await signedUp(page, email, 61_000)
    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })

    await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Send it again' }).click()
    ])

    await expect.poll(() => signUps.length).toBe(1)
    expect(signUps[0]!.get('cf-turnstile-response')).toBe('test-token')
  }, 60000)
})

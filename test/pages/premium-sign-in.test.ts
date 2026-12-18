import { describe, expect, it } from 'vitest'
import { $fetch, setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { addPocketBaseAuthCookie, authRecord, createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

const dashboardUrl = /\/premium\/dashboard\?initialLogin=true/
const signInButton = (page: TrackedPage) => page.getByRole('button', { name: 'Sign in', exact: true })
const errorText = (page: TrackedPage) => page.getByRole('alert').textContent()
const session = (page: TrackedPage) => page.evaluate(() => localStorage.getItem('pocketbase_auth') ?? '')

describe('Premium sign-in with an emailed code', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  /** Opens `path` with PocketBase mocked; `pendingCode` seeds a code requested `ageMs` ago (a reload, or Mail app trip). */
  async function open(path = '/premium/sign-in', pendingCode?: { ageMs: number }) {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    if (pendingCode) {
      await page.addInitScript((ageMs) => {
        const sentAt = Date.now() - ageMs
        sessionStorage.setItem(
          'premium-otp-pending',
          JSON.stringify({ email: 'test@example.com', otpId: 'otp-old', sentAt })
        )
      }, pendingCode.ageMs)
    }
    await page.goto(url(path), { waitUntil: 'networkidle' })

    return { page, pocketBase }
  }

  async function requestCode(page: TrackedPage, email = 'test@example.com') {
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await page.locator('#otp').waitFor({ state: 'visible', timeout: 10000 })
  }

  it('serves an email form and no key form to everyone', async () => {
    const html = await $fetch<string>('/premium/sign-in')
    const emailInput = html.match(/<input[^>]*id="email"[^>]*>/)![0]

    expect(emailInput).toContain('autocomplete="email"')
    expect(emailInput).toContain('inputmode="email"')
    expect(html).not.toContain('type="password"')
  })

  it('signs in: email, a wrong code, then the right one pasted with a space', async () => {
    const { page, pocketBase } = await open()

    // A mistyped domain gets a suggestion; the request carries the normalized address
    await page.getByLabel('Email', { exact: true }).fill('me@gmial.com')
    await page.getByRole('button', { name: /^Did you mean me@gmail.com/ }).waitFor({ state: 'visible' })
    await requestCode(page, '  Test@Example.COM ')
    expect(pocketBase.otp.requestBodies).toEqual([{ email: 'test@example.com' }])

    await page.locator('#otp').fill('111111')
    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")
    expect(page.url()).toContain('/premium/sign-in')

    await page.locator('#otp').fill('123 456')
    await page.waitForURL(dashboardUrl, { timeout: 10000 })

    expect(pocketBase.otp.authBodies.map((body) => body.password)).toEqual(['111111', '123456'])
    expect(pocketBase.otp.authVia).toEqual(['otp', 'otp'])
    expect(await page.evaluate(() => localStorage.getItem('premium-last-email'))).toBe(authRecord.email)
  }, 30000)

  it('checks a code once, against the newest email, and explains the limits', async () => {
    // A code from over a minute ago survives the reload, and "Send a new code" is available
    const { page, pocketBase } = await open('/premium/sign-in', { ageMs: 61_000 })
    pocketBase.otp.authStatus = 429

    await page.getByRole('button', { name: 'Send a new code' }).click()
    await expect.poll(() => pocketBase.otp.issuedIds).toEqual(['otp-1'])
    await page.locator('#otp').fill('123456')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Too many tries')
    // Not retried with the older email's id: each try counts against the account
    expect(pocketBase.otp.authBodies.map((body) => body.otpId)).toEqual(['otp-1'])

    pocketBase.otp.requestStatus = 429
    await page.getByRole('button', { name: 'Send a new code' }).click()
    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Please wait a minute')
  }, 30000)

  for (const link of ['?otpId=link-otp&otp=123456', '#otpId=link-otp&otp=123456']) {
    it(`fills the code from a ${link[0]} link, strips it, and signs in on a press`, async () => {
      const page = await createTrackedPage()
      // A signed-in visitor opening a link is not bounced to the dashboard, and keeps the session until a code works
      const pocketBase = createPocketBaseMockState()
      pocketBase.otp.code = '999999'

      await addPocketBaseAuthCookie(page, url('/'))
      await mockPocketBase(page, pocketBase)
      await page.goto(url(`/premium/sign-in${link}`), { waitUntil: 'networkidle' })

      await expect.poll(() => page.url()).not.toContain('otp')
      expect(await page.locator('#otp').inputValue()).toBe('123456')
      expect(pocketBase.otp.authBodies).toEqual([])
      expect(await session(page)).toContain(authRecord.id)

      // An expired link: the same 400 as a wrong code, and a new code is offered
      await signInButton(page).click()
      await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")
      expect(await session(page)).toContain(authRecord.id)

      pocketBase.otp.code = '123456'
      await page.getByRole('button', { name: 'Send a new code' }).click()
      await page.getByRole('button', { name: 'Email me a sign-in code' }).waitFor({ state: 'visible' })
      // A fresh visit (a hash-only change would not reload the page)
      await page.goto(url('/premium'), { waitUntil: 'networkidle' })
      await page.goto(url(`/premium/sign-in${link}`), { waitUntil: 'networkidle' })
      await signInButton(page).click()

      await page.waitForURL(dashboardUrl, { timeout: 10000 })
      expect(pocketBase.otp.authVia).toEqual(['link', 'link'])
    }, 30000)
  }

  it('still signs in from a ?license= link in an older customer email', async () => {
    const { page, pocketBase } = await open('/premium/sign-in?license=SHOP2-TEST-KEY')

    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    expect(pocketBase.requests).toContain('POST /api/collections/users/auth-with-password')
  }, 30000)

  it('forgets the remembered email on sign out, for shared devices', async () => {
    const page = await createTrackedPage()

    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem('premium-last-email', 'test@example.com')
      }
    })
    await mockPocketBase(page, createPocketBaseMockState())
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Sign out' }).click()

    // The test's auth cookie comes back on the next page load, so read storage whatever page this lands on
    const remembered = () => page.evaluate(() => localStorage.getItem('premium-last-email')).catch(() => 'navigating')
    await expect.poll(remembered, { timeout: 10000 }).toBeNull()
  }, 30000)
})

import { describe, expect, it } from 'vitest'
import { $fetch, setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import {
  addPocketBaseAuthCookie,
  authRecord,
  createPocketBaseMockState,
  mockPocketBase,
  validPocketbaseToken
} from '../pocketbase-mock'
import { project } from '../../config/project'

const dashboardUrl = /\/premium\/dashboard\?initialLogin=true/
const signInButton = (page: TrackedPage) => page.getByRole('button', { name: 'Sign in', exact: true })
const errorText = (page: TrackedPage) => page.getByRole('alert').textContent()
// eslint-disable-next-line no-restricted-globals -- Playwright page.evaluate runs in the browser outside Vue
const session = (page: TrackedPage) => page.evaluate(() => localStorage.getItem('pocketbase_auth') ?? '')

describe('Premium sign-in with an emailed code', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  async function open(path = '/premium/sign-in', pendingAgeMs?: number) {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    if (pendingAgeMs !== undefined) {
      await page.addInitScript((ageMs) => {
        // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
        sessionStorage.setItem(
          'premium-otp-pending',
          JSON.stringify({ email: 'test@example.com', otpId: 'otp-old', sentAt: Date.now() - ageMs })
        )
      }, pendingAgeMs)
    }
    await page.goto(url(path), { waitUntil: 'networkidle' })

    return { page, pocketBase }
  }

  it('serves an email form and no key form to everyone', async () => {
    const html = await $fetch<string>('/premium/sign-in')
    const emailInput = html.match(/<input[^>]*id="email"[^>]*>/)![0]

    expect(emailInput).toContain('autocomplete="email"')
    expect(emailInput).toContain('inputmode="email"')
    expect(html).not.toContain('type="password"')
    expect(html).not.toContain('We&#39;ve moved from license keys')
    expect(html).toContain(`href="mailto:${project.email}?subject=${encodeURIComponent('Help signing in to Premium')}"`)
  })

  it('signs in: email, a wrong code, then the right one pasted with a space', async () => {
    const { page, pocketBase } = await open()
    const supportLink = page.getByRole('link', { name: 'Contact Support' })

    await supportLink.waitFor({ state: 'visible' })
    expect(await supportLink.getAttribute('href')).toBe(
      `mailto:${project.email}?subject=${encodeURIComponent('Help signing in to Premium')}`
    )
    expect(await page.getByText("We've moved from license keys to email sign-in.", { exact: false }).count()).toBe(0)

    await page.getByLabel('Email', { exact: true }).fill('  Test@Example.COM ')
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await page.locator('#otp').waitFor({ state: 'visible', timeout: 10000 })
    await page
      .getByText("If test@example.com has Premium, we've sent a 6-digit code. It can take a minute.")
      .waitFor({ state: 'visible', timeout: 10000 })
    expect(pocketBase.otp.requestBodies).toEqual([{ email: 'test@example.com' }])

    await page.locator('#otp').fill('111111')
    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")
    expect(page.url()).toContain('/premium/sign-in')

    await page.locator('#otp').fill('123 456')
    await page.waitForURL(dashboardUrl, { timeout: 10000 })

    expect(pocketBase.otp.authBodies.map((body) => body.password)).toEqual(['111111', '123456'])
    expect(pocketBase.otp.authVia).toEqual(['otp', 'otp'])
    // eslint-disable-next-line no-restricted-globals -- Playwright page.evaluate runs in the browser outside Vue
    expect(await page.evaluate(() => localStorage.getItem('premium-last-email'))).toBe(authRecord.email)
  }, 30000)

  it('checks a code once, against the newest email, and explains the limits', async () => {
    const { page, pocketBase } = await open('/premium/sign-in', 61_000)
    pocketBase.otp.authStatus = 429

    await page.getByRole('button', { name: 'Send a new code' }).click()
    await expect.poll(() => pocketBase.otp.issuedIds).toEqual(['otp-1'])
    await page
      .getByText("If test@example.com has Premium, we've sent a 6-digit code. It can take a minute.")
      .waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('#otp').fill('123456')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Too many tries. Wait a few minutes')
    expect(pocketBase.otp.authBodies.map((body) => body.otpId)).toEqual(['otp-1'])

    pocketBase.otp.requestStatus = 429
    await page.getByRole('button', { name: 'Send a new code' }).click()
    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Please wait a minute')
  }, 30000)

  for (const link of ['?otpId=link-otp&otp=123456', '#otpId=link-otp&otp=123456']) {
    it(`fills the code from a ${link[0]} link, strips it, and signs in on a press`, async () => {
      const page = await createTrackedPage()
      const pocketBase = createPocketBaseMockState()
      pocketBase.otp.code = '999999'

      await addPocketBaseAuthCookie(page, url('/'))
      await mockPocketBase(page, pocketBase)
      await page.goto(url(`/premium/sign-in${link}`), { waitUntil: 'networkidle' })

      await expect.poll(() => page.url()).not.toContain('otp')
      expect(await page.locator('#otp').inputValue()).toBe('123456')
      expect(pocketBase.otp.authBodies).toEqual([])
      expect(await session(page)).toContain(authRecord.id)

      await signInButton(page).click()
      await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")
      expect(await session(page)).toContain(authRecord.id)

      pocketBase.otp.code = '123456'
      await page.getByRole('button', { name: 'Send a new code' }).click()
      await page.getByRole('button', { name: 'Email me a sign-in code' }).waitFor({ state: 'visible' })
      await page.goto(url(`/premium/sign-in${link}`), { waitUntil: 'networkidle' })
      await expect.poll(() => page.url()).not.toContain('otp')
      await signInButton(page).click()

      await page.waitForURL(dashboardUrl, { timeout: 10000 })
      expect(pocketBase.otp.authVia).toEqual(['link', 'link'])
    }, 30000)
  }

  it('drops a legacy license key from the URL without signing in', async () => {
    const { page, pocketBase } = await open('/premium/sign-in?license=SHOP2-TEST-KEY')

    await expect.poll(() => page.url()).not.toContain('license')
    await page
      .getByRole('status')
      .getByText("We've moved from license keys to email sign-in.", { exact: false })
      .waitFor({ state: 'visible', timeout: 10000 })
    expect(pocketBase.requests).toEqual([])
  }, 20000)

  it('drops a legacy license key whatever its letter case', async () => {
    const { page, pocketBase } = await open('/premium/sign-in?LICENSE=SHOP2-TEST-KEY')

    await expect.poll(() => page.url()).not.toMatch(/icense/i)
    await page
      .getByRole('status')
      .getByText("We've moved from license keys to email sign-in.", { exact: false })
      .waitFor({ state: 'visible', timeout: 10000 })
    expect(pocketBase.requests).toEqual([])
  }, 20000)

  it('still signs in when browser storage refuses writes (private mode)', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException('QuotaExceeded', 'QuotaExceededError')
      }
      Storage.prototype.removeItem = () => {
        throw new DOMException('QuotaExceeded', 'QuotaExceededError')
      }
    })
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    await page.getByLabel('Email', { exact: true }).fill('test@example.com')
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await page.locator('#otp').waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('#otp').fill('123456')

    await page.waitForURL(dashboardUrl, { timeout: 10000 })
  }, 30000)

  it('forgets the remembered email on sign out, for shared devices', async () => {
    const page = await createTrackedPage()

    await page.addInitScript(() => {
      // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
      if (!sessionStorage.getItem('seeded')) {
        // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
        sessionStorage.setItem('seeded', '1')
        // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
        localStorage.setItem('premium-last-email', 'test@example.com')
      }
    })
    await mockPocketBase(page, createPocketBaseMockState())
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Sign out' }).click()

    // eslint-disable-next-line no-restricted-globals -- Playwright page.evaluate runs in the browser outside Vue
    const remembered = () => page.evaluate(() => localStorage.getItem('premium-last-email')).catch(() => 'navigating')
    await expect.poll(remembered, { timeout: 10000 }).toBeNull()
  }, 30000)

  it('stays signed out when the cookie has no token but storage still holds the old session', async () => {
    const page = await createTrackedPage()

    await mockPocketBase(page, createPocketBaseMockState())
    await page
      .context()
      .addCookies([
        { name: 'pb_auth', value: encodeURIComponent(JSON.stringify({ token: '', model: null })), url: url('/') }
      ])
    await page.addInitScript(
      (value) => {
        // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
        if (!sessionStorage.getItem('seeded')) {
          // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
          sessionStorage.setItem('seeded', '1')
          // eslint-disable-next-line no-restricted-globals -- Playwright browser init script runs outside Vue
          localStorage.setItem('pocketbase_auth', value)
        }
      },
      JSON.stringify({ token: validPocketbaseToken, record: authRecord })
    )
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    await page.getByLabel('Email', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    expect(await session(page)).toBe('')
  }, 30000)

  it('warns via a persistent toast on the dashboard when email cannot be delivered', async () => {
    const page = await createTrackedPage()
    const undeliverableRecord = { ...authRecord, email_status: 'bounced' }

    await mockPocketBase(page, createPocketBaseMockState({ authRecord: undeliverableRecord }))
    await addPocketBaseAuthCookie(page, url('/'), undeliverableRecord)
    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })

    const toast = page.locator('[data-sonner-toast]')
    await toast.getByText("We can't deliver email to you").waitFor({ state: 'visible', timeout: 10000 })
    await toast.getByRole('button', { name: 'Contact support' }).waitFor({ state: 'visible' })
  }, 30000)
})

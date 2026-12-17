import { describe, expect, it } from 'vitest'
import { $fetch, setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, pushRoute, useTrackedPageFactory, type TrackedPage } from '../helper'
import {
  addPocketBaseAuthCookie,
  authRecord,
  createPocketBaseMockState,
  mockPocketBase,
  type PocketBaseMockState
} from '../pocketbase-mock'

const dashboardUrl = /\/premium\/dashboard\?initialLogin=true/

async function openSignIn(page: TrackedPage, pocketBase: PocketBaseMockState, path = '/premium/sign-in') {
  await mockPocketBase(page, pocketBase)
  await page.goto(url(path), { waitUntil: 'networkidle' })
}

async function requestCode(page: TrackedPage, email: string) {
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
  await page.locator('#otp').waitFor({ state: 'visible', timeout: 10000 })
}

const errorText = (page: TrackedPage) => page.getByRole('alert').textContent()

describe('Premium sign-in and dashboard', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  it('serves the email form to everyone, with the attributes browsers need to autofill', async () => {
    const html = await $fetch<string>('/premium/sign-in')

    expect(html).toMatch(/<input[^>]*id="email"[^>]*>/)

    const emailInput = html.match(/<input[^>]*id="email"[^>]*>/)![0]
    expect(emailInput).toContain('type="email"')
    expect(emailInput).toContain('autocomplete="email"')
    expect(emailInput).toContain('inputmode="email"')

    // No key form: email is the only way offered on the page
    expect(html).not.toContain('type="password"')
  })

  it('signs in with an emailed code: email, then code, then the dashboard', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openSignIn(page, pocketBase)
    await requestCode(page, '  Test@Example.COM ')

    // Emails are case-insensitive: the request carries the normalized address
    expect(pocketBase.otp.requestBodies).toEqual([{ email: 'test@example.com' }])

    const codeInput = page.locator('#otp')
    expect(await codeInput.getAttribute('autocomplete')).toBe('one-time-code')
    expect(await codeInput.getAttribute('inputmode')).toBe('numeric')
    expect(await codeInput.evaluate((input) => input === document.activeElement)).toBe(true)
    await page.locator('form').getByText('If test@example.com has Premium').waitFor({ state: 'visible' })

    // A pasted code with a space submits by itself
    await codeInput.fill('123 456')

    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor({ state: 'visible', timeout: 10000 })

    expect(pocketBase.otp.authBodies).toEqual([expect.objectContaining({ otpId: 'otp-1', password: '123456' })])
    // PocketBase records the login event itself; the browser only labels the method
    expect(pocketBase.otp.authVia).toEqual(['otp'])
    expect(pocketBase.loginEvents).toEqual([])
    expect(await page.evaluate(() => localStorage.getItem('premium-last-email'))).toBe(authRecord.email)

    // Signed in by email on this device: no "check your email" banner
    expect(await page.getByRole('heading', { name: 'Sign in with your email' }).count()).toBe(0)
  }, 30000)

  it('shows the same error for a wrong code and keeps the visitor on the code step', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openSignIn(page, pocketBase)
    await requestCode(page, 'test@example.com')
    await page.locator('#otp').fill('000000')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")
    expect(page.url()).toContain('/premium/sign-in')

    // A seventh character is dropped: the field keeps showing the code, which is not sent again
    await page.locator('#otp').press('End')
    await page.locator('#otp').press('1')

    expect(await page.locator('#otp').inputValue()).toBe('000000')
    expect(pocketBase.otp.authBodies).toHaveLength(1)
  }, 30000)

  it('suggests a fix for a mistyped domain only', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.requestDelayMs = 2000

    await openSignIn(page, pocketBase)
    const emailInput = page.getByLabel('Email', { exact: true })
    const suggestion = page.getByRole('button', { name: /^Did you mean/ })

    await emailInput.fill('me@gmial.com')
    await suggestion.waitFor({ state: 'visible' })
    expect(await suggestion.textContent()).toContain('me@gmail.com')

    // While the code is being sent, the address it goes to can't be changed
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    expect(await emailInput.getAttribute('readonly')).not.toBeNull()
    expect(await suggestion.isDisabled()).toBe(true)
    await page.locator('#otp').waitFor({ state: 'visible', timeout: 10000 })
    await page.getByRole('button', { name: 'Change' }).click()

    // Not a typo, just a name every object has
    await emailInput.fill('me@constructor')
    await expect.poll(() => suggestion.count()).toBe(0)
  }, 30000)

  it('checks each code once, against the newest email only', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    // A code was requested over a minute ago, so "Send a new code" is available
    await page.addInitScript(() => {
      sessionStorage.setItem(
        'premium-otp-pending',
        JSON.stringify({
          email: 'test@example.com',
          otpId: 'otp-old',
          sentAt: Date.now() - 61_000
        })
      )
    })
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    await page.getByRole('button', { name: 'Send a new code' }).click()
    await expect.poll(() => pocketBase.otp.issuedIds).toEqual(['otp-1'])

    // The older email's code: every try counts against the account's limit, so it is not retried with the old id
    await page.locator('#otp').fill('654321')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Use the code from the newest email')
    expect(pocketBase.otp.authBodies.map((body) => body.otpId)).toEqual(['otp-1'])
  }, 30000)

  it('does not check a code typed during a resend that fails', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.requestStatus = 429
    pocketBase.otp.requestDelayMs = 2000

    await mockPocketBase(page, pocketBase)
    await page.addInitScript(() => {
      sessionStorage.setItem(
        'premium-otp-pending',
        JSON.stringify({ email: 'test@example.com', otpId: 'otp-old', sentAt: Date.now() - 61_000 })
      )
    })
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    await page.getByRole('button', { name: 'Send a new code' }).click()
    await page.locator('#otp').fill('654321')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Please wait a minute')
    expect(pocketBase.otp.authBodies).toEqual([])
  }, 30000)

  it('gives up on a code check when the visitor leaves the page', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.authDelayMs = 2000

    await openSignIn(page, pocketBase)
    await requestCode(page, 'test@example.com')
    await page.locator('#otp').fill('123456')
    await expect.poll(() => pocketBase.otp.authBodies.length).toBe(1)

    await pushRoute(page, '/premium')
    // Long enough for the late answer to have arrived
    await new Promise((resolve) => setTimeout(resolve, 3000))

    expect(await page.evaluate(() => localStorage.getItem('pocketbase_auth') ?? '')).not.toContain(authRecord.id)
  }, 30000)

  const pasteLink = (page: TrackedPage, otp: string) =>
    page.evaluate((code) => (window.location.hash = `otpId=link-otp&otp=${code}`), otp)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 3000))
  const session = (page: TrackedPage) => page.evaluate(() => localStorage.getItem('pocketbase_auth') ?? '')

  it('drops a resend that answers after the visitor has left, with the code typed meanwhile', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openSignIn(page, pocketBase)
    await requestCode(page, 'test@example.com')
    // Past the resend delay, then a resend that takes a while
    await page.clock.install()
    await page.clock.fastForward(61_000)
    pocketBase.otp.requestDelayMs = 2000
    await page.getByRole('button', { name: 'Send a new code' }).click()
    await page.locator('#otp').fill('123456')

    await pushRoute(page, '/premium')
    await page.clock.resume()
    await settle()

    expect(pocketBase.otp.authBodies).toEqual([])
    expect(await session(page)).not.toContain(authRecord.id)
  }, 30000)

  it('lets a link take over from a code that is still being sent', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.requestDelayMs = 2000

    await openSignIn(page, pocketBase)
    await page.getByLabel('Email', { exact: true }).fill('test@example.com')
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await pasteLink(page, '123456')
    await settle()

    // Nothing is submitted: the link still waits for its press
    expect(pocketBase.otp.authBodies).toEqual([])
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    expect(pocketBase.otp.authBodies).toEqual([expect.objectContaining({ otpId: 'link-otp' })])
  }, 30000)

  it('lets a link take over from a code that is still being checked', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.authDelayMs = 2000

    await openSignIn(page, pocketBase)
    await requestCode(page, 'test@example.com')
    await page.locator('#otp').fill('123456')
    await expect.poll(() => pocketBase.otp.authBodies.length).toBe(1)
    await pasteLink(page, '123456')
    await settle()

    // The typed code would have been accepted: its answer is given up on
    expect(page.url()).toContain('/premium/sign-in')
    expect(await session(page)).not.toContain(authRecord.id)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(dashboardUrl, { timeout: 10000 })
  }, 30000)

  it('offers to sign in with a fresh link pasted after an expired one', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.code = '999999'

    await openSignIn(page, pocketBase, '/premium/sign-in?otpId=link-otp&otp=123456')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('button', { name: 'Send a new code' }).waitFor({ state: 'visible', timeout: 10000 })

    await pasteLink(page, '999999')

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(dashboardUrl, { timeout: 10000 })
  }, 30000)

  it('starts over at the email step when the stored code has expired', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    await page.addInitScript(() => {
      sessionStorage.setItem(
        'premium-otp-pending',
        JSON.stringify({
          email: 'test@example.com',
          otpId: 'otp-old',
          sentAt: Date.now() - 11 * 60_000
        })
      )
    })
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    await page.getByRole('button', { name: 'Email me a sign-in code' }).waitFor({ state: 'visible' })
    expect(await page.locator('#otp').count()).toBe(0)
  }, 30000)

  it('asks for a new code when the email link has expired', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    // PocketBase answers an expired code with the same 400 as a wrong one
    pocketBase.otp.code = '999999'

    await openSignIn(page, pocketBase, '/premium/sign-in?otpId=link-otp&otp=123456')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")

    await page.getByRole('button', { name: 'Send a new code' }).click()
    await page.getByRole('button', { name: 'Email me a sign-in code' }).waitFor({ state: 'visible' })
  }, 30000)

  it('explains rate limits on sending and on checking codes', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    pocketBase.otp.requestStatus = 429

    await openSignIn(page, pocketBase)
    await page.getByLabel('Email', { exact: true }).fill('test@example.com')
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Please wait a minute')

    pocketBase.otp.requestStatus = 200
    pocketBase.otp.authStatus = 429
    await requestCode(page, 'test@example.com')
    await page.locator('#otp').fill('123456')

    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain('Too many tries')
    await page.getByRole('button', { name: 'Send a new code' }).waitFor({ state: 'visible' })
  }, 30000)

  it('fills the code from the email link, clears it from the address bar, and waits for a press', async () => {
    const page = await createTrackedPage()
    // Signed in as one account, the link belongs to another
    const linkAccount = { ...authRecord, id: 'link-user', email: 'link@example.com' }
    const pocketBase = createPocketBaseMockState({ authRecord: linkAccount })

    // A signed-in visitor opening a link is not bounced to the dashboard before signing in as the link's user
    await addPocketBaseAuthCookie(page, url('/'))
    await openSignIn(page, pocketBase, '/premium/sign-in?otpId=link-otp&otp=123456')

    await expect.poll(() => page.url()).not.toContain('otp')
    expect(await page.locator('#otp').inputValue()).toBe('123456')

    // Link scanners open links too: nothing is submitted until the visitor presses the button
    expect(pocketBase.otp.authBodies).toEqual([])

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()

    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    expect(pocketBase.otp.authBodies).toEqual([expect.objectContaining({ otpId: 'link-otp', password: '123456' })])
    expect(pocketBase.otp.authVia).toEqual(['link'])
    expect(await page.evaluate(() => localStorage.getItem('premium-last-email'))).toBe('link@example.com')
  }, 30000)

  it('reads the code after # too, and an old link never signs anyone out', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()
    // A used or expired code is the same 400 as a wrong one
    pocketBase.otp.code = '999999'

    await addPocketBaseAuthCookie(page, url('/'))
    await openSignIn(page, pocketBase, '/premium/sign-in#otpId=link-otp&otp=123456')

    await expect.poll(() => page.url()).not.toContain('otp')
    expect(await page.locator('#otp').inputValue()).toBe('123456')
    expect(page.url()).toContain('/premium/sign-in')

    // Opening the link alone keeps the session
    expect(await page.evaluate(() => localStorage.getItem('pocketbase_auth'))).toContain(authRecord.id)

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect.poll(() => errorText(page), { timeout: 10000 }).toContain("That code didn't work")

    // A failed code keeps it too
    expect(await page.evaluate(() => localStorage.getItem('pocketbase_auth'))).toContain(authRecord.id)
    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor({ state: 'visible', timeout: 10000 })
  }, 30000)

  it('still signs in from a ?license= link in an older customer email', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openSignIn(page, pocketBase, '/premium/sign-in?license=SHOP2-TEST-KEY')

    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    expect(pocketBase.requests).toContain('POST /api/collections/users/auth-with-password')
    expect(pocketBase.loginEvents).toEqual([])

    // Key users are asked to try their email
    await page.getByRole('heading', { name: 'Sign in with your email' }).waitFor({ state: 'visible', timeout: 10000 })
  }, 30000)

  it('holds the email form back while a ?license= link signs in, and frees it if the key is refused', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({ delayPasswordAuthMs: 3000, passwordAuthStatus: 400 })

    await mockPocketBase(page, pocketBase)
    await page.goto(url('/premium/sign-in?license=SHOP2-OLD-KEY'))

    const sendButton = page.getByRole('button', { name: 'Email me a sign-in code' })
    await expect.poll(() => sendButton.isDisabled(), { timeout: 10000 }).toBe(true)
    expect(await page.getByLabel('Email', { exact: true }).isDisabled()).toBe(true)

    await expect.poll(() => sendButton.isDisabled(), { timeout: 10000 }).toBe(false)
  }, 30000)

  it('takes a code link pasted into the open tab, and strips it from the address bar', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openSignIn(page, pocketBase)
    await page.evaluate(() => (window.location.hash = 'otpId=link-otp&otp=123456'))

    await expect.poll(() => page.url()).not.toContain('otp')
    await expect.poll(() => page.locator('#otp').inputValue()).toBe('123456')

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(dashboardUrl, { timeout: 10000 })
  }, 30000)

  it('takes a second link pasted by a signed-in visitor, without leaving the page', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await addPocketBaseAuthCookie(page, url('/'))
    await openSignIn(page, pocketBase, '/premium/sign-in#otpId=first-link&otp=111111')
    await expect.poll(() => page.url()).not.toContain('otp')

    await page.evaluate(() => (window.location.hash = 'otpId=link-otp&otp=123456'))
    await expect.poll(() => page.locator('#otp').inputValue()).toBe('123456')
    await expect.poll(() => page.url()).not.toContain('otp')
    expect(page.url()).toContain('/premium/sign-in')

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(dashboardUrl, { timeout: 10000 })
    expect(pocketBase.otp.authBodies).toEqual([expect.objectContaining({ otpId: 'link-otp' })])
  }, 30000)

  async function openDashboard(page: TrackedPage, pocketBase: PocketBaseMockState) {
    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.addInitScript(() => {
      const opened: string[] = []
      ;(window as unknown as { openedUrls: string[] }).openedUrls = opened
      window.open = (target) => {
        opened.push(String(target))
        return null
      }
    })
    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor({ state: 'visible', timeout: 10000 })
  }

  const openedUrls = (page: TrackedPage) =>
    page.evaluate(() => (window as unknown as { openedUrls: string[] }).openedUrls)

  it('lets a key user check that email sign-in works, without leaving the dashboard', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await openDashboard(page, pocketBase)

    await page.getByRole('button', { name: 'Check it works' }).click()

    const emailInput = page.getByLabel('Email', { exact: true })
    await emailInput.waitFor({ state: 'visible', timeout: 10000 })
    expect(await emailInput.inputValue()).toBe(authRecord.email)
    expect(await emailInput.getAttribute('readonly')).not.toBeNull()

    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await page.locator('#otp').fill('123456')

    await page.getByText('All set. Next time, sign in with your email.').waitFor({ state: 'visible', timeout: 10000 })
    expect(pocketBase.otp.authVia).toEqual(['otp'])
  }, 30000)

  it('never offers the code check to an unverified account, whose key the first code sign-in would replace', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({ authRecord: { ...authRecord, verified: false } })

    await openDashboard(page, pocketBase)

    expect(await page.getByRole('heading', { name: 'Sign in with your email' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Check it works' }).count()).toBe(0)
  }, 30000)

  it('forgets the remembered email on sign out, for shared devices', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1')
        localStorage.setItem('premium-last-email', 'test@example.com')
        localStorage.setItem('premium-last-method', 'otp')
        sessionStorage.setItem('premium-otp-pending', '{}')
      }
    })
    await openDashboard(page, pocketBase)

    await page.getByRole('button', { name: 'Sign out' }).click()

    // The test's auth cookie comes back on the next page load, so read storage whatever page this lands on
    const remembered = () =>
      page
        .evaluate(() => [
          localStorage.getItem('premium-last-email'),
          localStorage.getItem('premium-last-method'),
          sessionStorage.getItem('premium-otp-pending')
        ])
        .catch(() => 'navigating')
    await expect.poll(remembered, { timeout: 10000 }).toEqual([null, null, null])
  }, 30000)

  it('drops the code step of other tabs on sign out, for shared devices', async () => {
    // Two tabs of one browser: they share local storage
    const context = await (await createTrackedPage()).context().browser()!.newContext()
    const page = (await context.newPage()) as TrackedPage

    await openSignIn(page, createPocketBaseMockState())
    await requestCode(page, 'test@example.com')
    const pendingStep = await page.evaluate(() => sessionStorage.getItem('premium-otp-pending')!)

    const otherTab = (await context.newPage()) as TrackedPage
    await openDashboard(otherTab, createPocketBaseMockState())
    await otherTab.getByRole('button', { name: 'Sign out' }).click()

    // The open tab starts over, with no address left on screen
    const emailField = page.getByLabel('Email', { exact: true })
    await expect.poll(() => emailField.isVisible(), { timeout: 10000 }).toBe(true)
    expect(await emailField.inputValue()).toBe('')
    expect(await page.locator('body').textContent()).not.toContain('test@example.com')

    // A tab that was asleep then still has the step stored, and drops it on reload. The other tab's test login comes
    // back on each of its page loads, so close it and sign out again first
    await otherTab.close()
    await context.clearCookies()
    await page.evaluate((step) => {
      localStorage.removeItem('pocketbase_auth')
      sessionStorage.setItem('premium-otp-pending', step)
    }, pendingStep)
    await page.reload({ waitUntil: 'networkidle' })
    await emailField.waitFor({ state: 'visible', timeout: 10000 })
    expect(await page.locator('#otp').count()).toBe(0)
    await context.close()
  }, 60000)

  it('warns when mail to the account email cannot be delivered', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({ authRecord: { ...authRecord, email_status: 'bounced' } })

    await openDashboard(page, pocketBase)

    await page.getByRole('heading', { name: "We can't deliver email to you" }).waitFor({ state: 'visible' })
    expect(await page.getByRole('button', { name: 'Check it works' }).count()).toBe(0)
  }, 30000)

  it('opens the billing portal from billing_source, even when the key prefix says otherwise', async () => {
    const page = await createTrackedPage()
    // Bought with Stripe first (SHOP2 key), then switched to Ko-fi: the key keeps its old prefix
    const pocketBase = createPocketBaseMockState({
      authRecord: { ...authRecord, username: 'SHOP2-OLD-KEY', billing_source: 'kofi' }
    })

    await openDashboard(page, pocketBase)
    await page.getByRole('button', { name: 'Cancel or manage subscription' }).click()

    await expect.poll(() => openedUrls(page)).toEqual(['https://ko-fi.com/account'])
  }, 30000)

  it('falls back to the key prefix when billing_source is empty', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({ authRecord: { ...authRecord, username: 'SHOP2-OLD-KEY' } })

    await openDashboard(page, pocketBase)
    await page.getByRole('button', { name: 'Cancel or manage subscription' }).click()

    await expect
      .poll(() => openedUrls(page))
      .toEqual(['https://www.refinedsoft.com/shop-premium-features-discord-role/#/portal/account'])
  }, 30000)

  it('falls back to the key prefix when billing_source is a value this build does not know', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      authRecord: { ...authRecord, username: 'SHOP2-OLD-KEY', billing_source: 'paddle' }
    })

    await openDashboard(page, pocketBase)
    await page.getByRole('button', { name: 'Cancel or manage subscription' }).click()

    await expect
      .poll(() => openedUrls(page))
      .toEqual(['https://www.refinedsoft.com/shop-premium-features-discord-role/#/portal/account'])
  }, 30000)

  it('sends platforms without a portal to support instead of the key prefix portal', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      authRecord: { ...authRecord, username: 'KOFI-OLD-KEY', billing_source: 'sellapp_llc' }
    })

    await openDashboard(page, pocketBase)

    // The support fallback is a mailto: link (not observable here) plus its Matomo event
    await page.route('https://matomo.akbal.dev/**', (route) => route.abort())
    await page.evaluate(() => {
      ;(window as unknown as { _paq: unknown[][] })._paq = []
    })
    await page.getByRole('button', { name: 'Cancel or manage subscription' }).click()

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { _paq: unknown[][] })._paq.map((event) => event[2])))
      .toContain('Click "Subscription support fallback"')
    expect(await openedUrls(page)).toEqual([])
  }, 30000)
})

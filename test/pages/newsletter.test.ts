import { describe, expect, it } from 'vitest'
import { fetch, setup, url } from '@nuxt/test-utils'
import { collectConsoleProblems, defaultSetupConfig, useTrackedPageFactory } from '../helper'
import { dayInMs, email, fakeMailTool, signedUp, signUpOnHomePage } from '../newsletter-helper'
import { getMailbox } from '../../app/assets/js/mailbox'
import { localeCodes, defaultLocale } from '../../config/i18n'

const redirectFields = (origin: string, prefix: string) => ({
  redirect_after_subscription_pending: `${origin}${prefix}/newsletter`,
  redirect_after_already_subscribed: `${origin}${prefix}/newsletter?state=already`,
  redirect_after_subscribed: `${origin}${prefix}/newsletter?state=confirmed`
})

describe('Newsletter sign-up without a Turnstile key', async () => {
  await setup({
    ...defaultSetupConfig,
    env: { ...defaultSetupConfig.env, NUXT_PUBLIC_TURNSTILE_SITE_KEY: '' }
  })

  const createTrackedPage = useTrackedPageFactory()

  it.each([
    ['/', ''],
    ['/es', '/es']
  ])(
    'sends the visitor to the newsletter page of their language and origin: %s',
    async (path, prefix) => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const signUps = await fakeMailTool(page)
      const turnstileRequests: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('challenges.cloudflare.com')) turnstileRequests.push(request.url())
      })

      const tab = await signUpOnHomePage(page, path)
      await tab.getByText(email).waitFor()

      const origin = new URL(url('/')).origin
      expect(tab.url()).toBe(`${origin}${prefix}/newsletter`)
      expect(Object.fromEntries(signUps[0]!)).toEqual({ email, name: '', ...redirectFields(origin, prefix) })
      expect(turnstileRequests).toEqual([])
      expect(problems).toEqual([])
    },
    60000
  )

  it('uses the origin of a mirror in the redirect fields and the "Change email" link', async () => {
    const mirror = 'https://alt4.r34.app'
    const page = await createTrackedPage()
    await page.route(`${mirror}/**`, async (route) => {
      const { pathname, search } = new URL(route.request().url())
      await route.fulfill({ response: await route.fetch({ url: url(pathname + search) }) })
    })
    await signedUp(page, email)

    await page.goto(`${mirror}/ru`, { waitUntil: 'networkidle' })
    const fields = await page
      .locator('#newsletter input[name^="redirect_"]')
      .evaluateAll((inputs) =>
        Object.fromEntries((inputs as HTMLInputElement[]).map((input) => [input.name, input.value]))
      )
    expect(fields).toEqual(redirectFields(mirror, '/ru'))

    await page.goto(`${mirror}/ru/newsletter`, { waitUntil: 'networkidle' })
    const changeEmail = page.locator('a[href$="#newsletter"]')
    expect(await changeEmail.evaluate((link: HTMLAnchorElement) => link.href)).toBe(`${mirror}/ru#newsletter`)

    await changeEmail.click()
    await page.waitForURL(`${mirror}/ru#newsletter`)
    await expect
      .poll(() =>
        page
          .locator('#newsletter input[type="email"]')
          .evaluate(
            (input) => input.getBoundingClientRect().top >= 0 && input.getBoundingClientRect().bottom <= innerHeight
          )
      )
      .toBe(true)
  }, 60000)

  it('opens only the mailbox from a page without navigation or ads, by keyboard', async () => {
    const page = await createTrackedPage()
    const problems = collectConsoleProblems(page)
    await page.context().route('https://mail.google.com/**', (route) => route.fulfill({ body: 'mailbox' }))
    await signedUp(page, email)
    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })
    await page.getByText(email).waitFor()
    expect(await page.locator('main p').first().textContent()).toContain(
      `We sent an email to ${email}. Tap the button in it to confirm your address.`
    )

    expect(await page.locator('nav, header').count()).toBe(0)
    const origin = new URL(url('/')).origin
    const scripts = await page.locator('script[src]').evaluateAll((all) => all.map((s) => (s as HTMLScriptElement).src))
    expect(scripts.filter((src) => !src.startsWith(`${origin}/_nuxt/`))).toEqual([])

    const open = page.getByRole('link', { name: 'Open Gmail' })
    await page.keyboard.press('Tab')
    expect(await open.evaluate((link) => link === document.activeElement)).toBe(true)

    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.keyboard.press('Enter')])
    await tab.waitForLoadState()

    expect(tab.url()).toContain('https://mail.google.com/mail/u/0/#search/from%3A(news%40r34.app)')
    expect(page.context().pages()).toHaveLength(2)
    expect(page.url()).toBe(url('/newsletter'))
    expect(problems).toEqual([])
  }, 60000)

  it('sends the same form again only after 60 seconds', async () => {
    const fresh = await createTrackedPage()
    await signedUp(fresh, email)
    await fresh.goto(url('/newsletter'), { waitUntil: 'networkidle' })
    expect(await fresh.getByRole('button', { name: 'Send it again' }).isDisabled()).toBe(true)

    const page = await createTrackedPage()
    const signUps = await fakeMailTool(page)
    await signedUp(page, email, 61_000)
    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })

    const resend = page.getByRole('button', { name: 'Send it again' })
    await Promise.all([page.context().waitForEvent('page'), resend.click()])

    await expect.poll(() => signUps.length).toBe(1)
    expect(signUps[0]!.get('email')).toBe(email)
    await expect.poll(() => resend.isDisabled()).toBe(true)
  }, 60000)

  it('forgets the address after one day and then shows the text without it', async () => {
    const page = await createTrackedPage()
    await signedUp(page, email, dayInMs + 1000)
    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })

    await page.getByText('We sent you an email. Tap the button in it to confirm your address.').waitFor()
    // eslint-disable-next-line no-restricted-properties -- reads the browser's storage from the test
    expect(await page.evaluate(() => window.localStorage.getItem('newsletter-signup'))).toBeNull()
    expect(await page.getByText(email).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Send it again' }).count()).toBe(0)
  }, 60000)

  it('still loads pages and /newsletter when the browser blocks storage', async () => {
    const page = await createTrackedPage()
    const problems = collectConsoleProblems(page)

    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException("Failed to read the 'localStorage' property from 'Window'", 'SecurityError')
        }
      })
    })

    await page.goto(url('/legal'), { waitUntil: 'networkidle' })
    expect(await page.locator('h1').textContent()).toContain('Legal')

    await page.goto(url('/newsletter?state=confirmed'), { waitUntil: 'networkidle' })
    expect(await page.locator('h1').textContent()).toContain('Your email is confirmed')

    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })
    await page.getByText('We sent you an email. Tap the button in it to confirm your address.').waitFor()
    expect(problems).toEqual([])
  }, 60000)

  it('ignores an incomplete stored signup object without throwing', async () => {
    const page = await createTrackedPage()
    const problems = collectConsoleProblems(page)
    await page.addInitScript(() => {
      // eslint-disable-next-line no-restricted-properties -- seeds malformed browser storage for the test
      window.localStorage.setItem('newsletter-signup', '{}')
    })

    await page.goto(url('/newsletter'), { waitUntil: 'networkidle' })
    await page.getByText('We sent you an email. Tap the button in it to confirm your address.').waitFor()
    expect(problems).toEqual([])
  }, 60000)

  it.each([
    ['already', "You're already on the list", null],
    [
      'confirmed',
      'Your email is confirmed',
      'On the 1st of each month we email you the link to enter the giveaway. The prize is a free month without ads.'
    ]
  ])(
    'shows the %s state with a way home',
    async (state, heading, text) => {
      const page = await createTrackedPage()
      await page.goto(url(`/newsletter?state=${state}`), { waitUntil: 'networkidle' })

      expect(await page.locator('h1').textContent()).toContain(heading)
      if (text) expect(await page.locator('main p').textContent()).toContain(text)
      expect(
        await page.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
      ).toEqual(['/'])
    },
    60000
  )

  it('exists in every language, hidden from search engines', async () => {
    const paths = [...localeCodes].map((code) => (code === defaultLocale ? '/newsletter' : `/${code}/newsletter`))

    for (const path of paths) {
      for (const query of ['', '?state=confirmed']) {
        const response = await fetch(path + query)
        const html = await response.text()

        expect(response.status, path + query).toBe(200)
        expect(html, path + query).toMatch(/<meta name="robots" content="noindex, nofollow"/)
        expect(html, path + query).not.toContain('pages.newsletter.')
      }
    }

    const sitemapIndex = await (await fetch('/sitemap_index.xml')).text()
    const sitemaps = [...sitemapIndex.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]!).pathname)
    const entries = (await Promise.all(sitemaps.map(async (path) => (await fetch(path)).text()))).join('')

    expect(entries).toContain('/legal</loc>')
    expect(entries).not.toContain('/newsletter')
  }, 60000)

  it.each([
    ['a@googlemail.com', 'Gmail'],
    ['a@Hotmail.co.uk', 'Outlook'],
    ['a@live.fr', 'Outlook'],
    ['a@yahoo.com.br', 'Yahoo'],
    ['a@me.com', 'iCloud'],
    ['a@pm.me', 'Proton'],
    ['a@qq.com', 'QQ'],
    ['a@bk.ru', 'Mail.ru'],
    ['a@ya.ru', 'Yandex'],
    ['a@example.com', undefined],
    ['a@notgmail.com', undefined],
    ['a@live.example.com', undefined]
  ])('knows the mailbox of %s', (address, name) => {
    expect(getMailbox(address)?.name).toBe(name)
  })
})

import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { addPocketBaseAuthCookie, createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

process.env.NUXT_PUBLIC_SENTRY_DSN = 'https://key@sentry.invalid/1'

function readEnvelope(body: Buffer) {
  const marker = body.indexOf('{"segment_id":')
  if (marker === -1) return body.toString()

  const recording = body.subarray(body.indexOf('\n', marker) + 1)

  return (
    body.subarray(0, body.length - recording.length).toString() +
    (recording[0] === 0x78 ? inflateSync(recording) : recording).toString()
  )
}

function flushReplay(page: TrackedPage) {
  return page.evaluate(async () => {
    const carrier = (window as Window & { __SENTRY__?: Record<string, unknown> & { version: string } }).__SENTRY__
    const client = carrier?.[carrier.version] as
      | {
          defaultCurrentScope?: {
            getClient: () => {
              getIntegrationByName: (name: string) => {
                flush: () => Promise<void>
                _replay?: { isEnabled: () => boolean }
              }
            }
          }
        }
      | undefined
    const replay = client?.defaultCurrentScope?.getClient()?.getIntegrationByName('Replay')

    if (replay?._replay?.isEnabled()) await replay.flush()

    return Boolean(replay?._replay?.isEnabled())
  })
}

describe('Premium sign-in with Sentry Replay running', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  it('records a sign-in link visit without the code', async () => {
    const page = await createTrackedPage()
    const envelopes: string[] = []

    await mockPocketBase(page, createPocketBaseMockState())
    await page.route('https://sentry.invalid/**', async (route) => {
      envelopes.push(readEnvelope(route.request().postDataBuffer()!))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(() => {
      Math.random = () => 0.01
      const now = Date.now.bind(Date)
      Date.now = () => now() + ((window as Window & { __skippedMs?: number }).__skippedMs ?? 0)
    })
    await page.goto(url('/premium/sign-in#otpId=secretotpid&otp=918273'), { waitUntil: 'networkidle' })

    await page.locator('h1').click()
    await expect.poll(() => flushReplay(page), { timeout: 15000 }).toBe(true)

    await expect
      .poll(
        async () => {
          await flushReplay(page)
          return envelopes.join('\n')
        },
        { timeout: 30000, interval: 1000 }
      )
      .toContain('"segment_id":')

    const recorded = envelopes.join('\n')
    expect(recorded).toContain('/premium/sign-in')
    expect(recorded).not.toContain('secretotpid')
    expect(recorded).not.toContain('918273')

    // The address is on screen next to the code field and in the toast
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('button', { name: 'Send a new code' }).click()
    await page.getByLabel('Email', { exact: true }).fill('private.person@example.com')
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click()
    await page.getByText('If private.person@example.com has Premium', { exact: false }).waitFor({ state: 'visible' })
    await expect
      .poll(
        async () => {
          await flushReplay(page)
          return envelopes.join('\n')
        },
        { timeout: 15000, interval: 1000 }
      )
      .toContain('Send a new code in')
    expect(envelopes.join('\n')).not.toContain('private.person')

    // Pasting a code link into an open idle tab stops Replay before its next snapshot
    await page.evaluate(() => {
      ;(window as Window & { __skippedMs?: number }).__skippedMs = 70_000
      window.location.hash = 'otpId=pastedid&otp=445566'
      document.body.click()
    })
    await expect.poll(() => page.locator('#otp').inputValue()).toBe('445566')
    await expect.poll(() => page.url()).not.toContain('pastedid')
    expect(await flushReplay(page)).toBe(false)
    expect(envelopes.join('\n')).not.toContain('pastedid')
    expect(envelopes.join('\n')).not.toContain('445566')
  }, 60000)

  it('records a dashboard visit with the Lifetime offer and an app error without the account email', async () => {
    const page = await createTrackedPage()
    const envelopes: string[] = []
    const record = {
      id: 'replay-member',
      collectionName: 'users',
      verified: true,
      email: 'replay+member@example.test',
      username: 'SHOP2-REPLAY-1',
      created: new Date(Date.now() - 8 * 86400_000).toISOString().replace('T', ' '),
      subscription_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
      billing_source: 'stripe_llc'
    }

    await mockPocketBase(page, createPocketBaseMockState({ authRecord: record }))
    await addPocketBaseAuthCookie(page, url('/'), record)
    await page.route('https://matomo.akbal.dev/**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '' })
    )
    await page
      .context()
      .route('https://refinedsoft.sell.app/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Checkout</body></html>' })
      )
    await page.route('https://sentry.invalid/**', async (route) => {
      envelopes.push(readEnvelope(route.request().postDataBuffer()!))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(() => {
      Math.random = () => 0.01
    })

    await page.goto(url('/premium/dashboard'), { waitUntil: 'networkidle' })
    const cta = page.getByTestId('lifetime-offer-cta')
    await cta.waitFor({ state: 'visible' })
    expect(await cta.getAttribute('href')).toContain('email=replay%2Bmember%40example.test')

    // Interact so Sentry starts and Replay records the DOM snapshot, then click the CTA and trigger an app error
    await page.locator('h1').click()
    await expect.poll(() => flushReplay(page), { timeout: 20000 }).toBe(true)

    const [popup] = await Promise.all([page.waitForEvent('popup'), cta.click()])
    await popup.close()

    await page.evaluate(() => {
      const error = new Error('dashboard replay privacy test')
      error.stack = ''
      ;(
        document.querySelector('#__nuxt') as unknown as {
          __vue_app__: {
            config: {
              globalProperties: { $nuxt: { callHook: (name: string, ...args: unknown[]) => Promise<void> } }
            }
          }
        }
      ).__vue_app__.config.globalProperties.$nuxt.callHook('vue:error', error, null, 'render')
    })

    await expect
      .poll(
        async () => {
          await flushReplay(page)
          const recorded = envelopes.join('\n')
          return recorded.includes('"segment_id":') && recorded.includes('dashboard replay privacy test')
        },
        { timeout: 30000, interval: 1000 }
      )
      .toBe(true)

    const recorded = envelopes.join('\n')
    expect(recorded).toContain('dashboard replay privacy test')
    expect(recorded).toContain('/premium/dashboard')
    expect(recorded).toContain('lifetime-offer-card')
    expect(/replay(?:\+|%2B|%252B)member/i.test(recorded)).toBe(false)
  }, 90000)
})

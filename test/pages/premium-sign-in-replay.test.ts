import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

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
})

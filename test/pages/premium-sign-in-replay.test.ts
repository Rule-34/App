import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, pushRoute, useTrackedPageFactory, type TrackedPage } from '../helper'
import { createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

// Sentry is off in tests. This suite starts the browser's, with a DSN only the browser mock below answers
process.env.NUXT_PUBLIC_SENTRY_DSN = 'https://key@sentry.invalid/1'

/** An envelope as text, with Replay's compressed recording inflated. */
function readEnvelope(body: Buffer) {
  const marker = body.indexOf('{"segment_id":')
  if (marker === -1) return body.toString()

  const recording = body.subarray(body.indexOf('\n', marker) + 1)

  // 0x78 starts a zlib stream
  return (
    body.subarray(0, body.length - recording.length).toString() +
    (recording[0] === 0x78 ? inflateSync(recording) : recording).toString()
  )
}

type ReplayIntegration = { flush: () => Promise<void>; _replay?: { isEnabled: () => boolean } }

/** What Sentry and this test keep on the page's `window`. */
type SentryWindow = Window & {
  __SENTRY__?: Record<string, unknown> & { version: string }
  __skippedMs?: number
}

/** Calls the running Replay integration in the page: whether it records, or sends what it has buffered. */
function replay(page: TrackedPage, action: 'isRecording' | 'flush') {
  return page.evaluate(async (name) => {
    const carrier = (window as SentryWindow).__SENTRY__
    const client = carrier && (carrier[carrier.version] as { defaultCurrentScope?: { getClient: () => unknown } })
    const integration = (
      client?.defaultCurrentScope?.getClient() as
        { getIntegrationByName: (name: string) => ReplayIntegration | undefined } | undefined
    )?.getIntegrationByName('Replay')

    // Only while recording: `flush()` on a stopped Replay starts it again
    if (name === 'flush' && integration?._replay?.isEnabled()) await integration.flush()

    return Boolean(integration?._replay?.isEnabled())
  }, action)
}

describe('Premium sign-in with Sentry Replay running', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  /** Opens a sign-in URL with Replay recording; returns what the browser sends to Sentry. */
  async function openRecorded(page: TrackedPage, path: string) {
    const envelopes: string[] = []

    await mockPocketBase(page, createPocketBaseMockState())
    await page.route('https://sentry.invalid/**', async (route) => {
      envelopes.push(readEnvelope(route.request().postDataBuffer()!))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(() => {
      // Sample every session, so Replay records
      Math.random = () => 0.01

      // Lets a test skip ahead, as if the tab had been idle
      const now = Date.now.bind(Date)
      Date.now = () => now() + ((window as SentryWindow).__skippedMs ?? 0)
    })
    await page.goto(url(path), { waitUntil: 'networkidle' })

    // Sentry starts after the first interaction
    await page.locator('h1').click()
    await expect.poll(() => replay(page, 'isRecording'), { timeout: 15000 }).toBe(true)

    return () => envelopes.join('\n')
  }

  it('records a sign-in link visit without the code', async () => {
    const page = await createTrackedPage()
    const sent = await openRecorded(page, '/premium/sign-in#otpId=secretotpid&otp=918273')

    // Replay sends nothing shorter than 5 s, so keep asking
    await expect
      .poll(
        async () => {
          await replay(page, 'flush')
          return sent()
        },
        { timeout: 30000, interval: 1000 }
      )
      .toContain('"segment_id":')

    expect(sent()).toContain('/premium/sign-in')
    expect(sent()).not.toContain('secretotpid')
    expect(sent()).not.toContain('918273')
  }, 60000)

  it('never records the key of a ?license= link, even one that is refused', async () => {
    const page = await createTrackedPage()
    const envelopes: string[] = []

    await mockPocketBase(page, createPocketBaseMockState({ passwordAuthStatus: 400 }))
    await page.route('https://sentry.invalid/**', async (route) => {
      envelopes.push(readEnvelope(route.request().postDataBuffer()!))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(() => {
      Math.random = () => 0.01
    })
    await page.goto(url('/premium/sign-in?license=SHOP2-SECRETKEY'), { waitUntil: 'networkidle' })
    await page.locator('h1').click()

    // The key was refused and stays in the URL, so Sentry holds off
    await new Promise((resolve) => setTimeout(resolve, 3000))
    expect(await replay(page, 'isRecording')).toBe(false)

    // It starts after the next navigation, and records without the key
    await pushRoute(page, '/premium')
    await expect.poll(() => replay(page, 'isRecording'), { timeout: 15000 }).toBe(true)
    await expect
      .poll(
        async () => {
          await replay(page, 'flush')
          return envelopes.join('\n')
        },
        { timeout: 30000, interval: 1000 }
      )
      .toContain('"segment_id":')

    expect(envelopes.join('\n')).not.toContain('SECRETKEY')
  }, 60000)

  it('stops recording before a link pasted into an idle tab can be snapshotted', async () => {
    const page = await createTrackedPage()
    const sent = await openRecorded(page, '/premium/sign-in')

    // The first event after a long idle makes Replay take a new snapshot, page URL included
    await page.evaluate(() => {
      ;(window as SentryWindow).__skippedMs = 70_000
      window.location.hash = 'otpId=secretotpid&otp=918273'
      document.body.click()
    })

    await expect.poll(() => page.locator('#otp').inputValue()).toBe('918273')
    await expect.poll(() => page.url()).not.toContain('secretotpid')

    // Stopped, with what it had buffered dropped: none of the recording goes out
    expect(await replay(page, 'isRecording')).toBe(false)
    expect(sent()).not.toContain('replay_recording')
    expect(sent()).not.toContain('secretotpid')
    expect(sent()).not.toContain('918273')
  }, 60000)
})

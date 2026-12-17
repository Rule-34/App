import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

// Sentry is off in tests. This suite starts the browser's, with a DSN only the browser mock below answers
process.env.NUXT_PUBLIC_SENTRY_DSN = 'https://key@sentry.invalid/1'

/** An envelope as text, with Replay's compressed recording inflated. */
function readEnvelope(body: Buffer) {
  const marker = body.indexOf('{"segment_id":')
  if (marker === -1) return body.toString()

  const recording = body.subarray(body.indexOf('\n', marker) + 1)

  // 0x78 starts a zlib stream
  return body.subarray(0, marker).toString() + (recording[0] === 0x78 ? inflateSync(recording) : recording).toString()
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

  it('stops recording before a link pasted into an idle tab can be snapshotted', async () => {
    const page = await createTrackedPage()
    const envelopes: string[] = []

    await mockPocketBase(page, createPocketBaseMockState())
    await page.route('https://sentry.invalid/**', async (route) => {
      envelopes.push(readEnvelope(route.request().postDataBuffer()!))
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    })
    await page.addInitScript(() => {
      // Sample every session, so Replay records
      Math.random = () => 0.01

      // Lets the test skip ahead, as if the tab had been idle
      const now = Date.now.bind(Date)
      Date.now = () => now() + ((window as SentryWindow).__skippedMs ?? 0)
    })
    await page.goto(url('/premium/sign-in'), { waitUntil: 'networkidle' })

    // Sentry starts after the first interaction
    await page.locator('h1').click()
    await expect.poll(() => replay(page, 'isRecording'), { timeout: 15000 }).toBe(true)
    // Replay sends nothing shorter than 5 s
    await new Promise((resolve) => setTimeout(resolve, 6000))

    // The first event after a long idle makes Replay take a new snapshot, page URL included
    await page.evaluate(() => {
      ;(window as SentryWindow).__skippedMs = 70_000
      window.location.hash = 'otpId=secretotpid&otp=918273'
      document.body.click()
    })

    await expect.poll(() => page.locator('#otp').inputValue()).toBe('918273')
    expect(page.url()).not.toContain('secretotpid')

    // The new snapshot starts the recording over, and Replay sends nothing shorter than 5 s
    await new Promise((resolve) => setTimeout(resolve, 6000))
    await replay(page, 'flush')
    await new Promise((resolve) => setTimeout(resolve, 3000))

    expect(await replay(page, 'isRecording')).toBe(false)
    expect(envelopes.join('\n')).not.toContain('secretotpid')
  }, 60000)
})

import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { defaultSetupConfig, useTrackedPageFactory, type TrackedPage } from '../helper'
import { createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'

// Sentry is off in tests. This suite starts the browser's, with a DSN only the mock below answers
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

type ReplayWindow = Window & {
  __SENTRY__?: Record<string, unknown> & { version: string }
}

/** Whether Replay records and, while it does, sends what it has buffered. */
function flushReplay(page: TrackedPage) {
  return page.evaluate(async () => {
    const carrier = (window as ReplayWindow).__SENTRY__
    const client = carrier && (carrier[carrier.version] as { defaultCurrentScope?: { getClient: () => unknown } })
    const replay = (
      client?.defaultCurrentScope?.getClient() as
        | {
            getIntegrationByName: (name: string) => {
              flush: () => Promise<void>
              _replay?: { isEnabled: () => boolean }
            }
          }
        | undefined
    )?.getIntegrationByName('Replay')

    // Only while recording: `flush()` on a stopped Replay starts it again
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
    // Sample every session, so Replay records
    await page.addInitScript(() => (Math.random = () => 0.01))
    await page.goto(url('/premium/sign-in#otpId=secretotpid&otp=918273'), { waitUntil: 'networkidle' })

    // Sentry starts after the first interaction, and only once the sign-in page has stripped the code from the URL
    await page.locator('h1').click()
    await expect.poll(() => flushReplay(page), { timeout: 15000 }).toBe(true)

    // Replay sends nothing shorter than 5 s, so keep asking
    await expect
      .poll(
        async () => {
          await flushReplay(page)
          return envelopes.join('\n')
        },
        { timeout: 30000, interval: 1000 }
      )
      .toContain('"segment_id":')

    expect(envelopes.join('\n')).toContain('/premium/sign-in')
    expect(envelopes.join('\n')).not.toContain('secretotpid')
    expect(envelopes.join('\n')).not.toContain('918273')
  }, 60000)
})

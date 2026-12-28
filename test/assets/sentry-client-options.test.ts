import { describe, expect, it } from 'vitest'
import type * as Sentry from '@sentry/nuxt'
import {
  buildSentryClientInitOptions,
  ignoreErrors,
  isChunkLoadError,
  isSafariNativeTrackMenuError,
  isUnknownOrExtensionError
} from '../../sentry.client.options'
import { scrubDeep } from '../../app/assets/js/sign-in-code'

describe('Sentry client options', () => {
  const mockSentry = {
    replayIntegration: (options: unknown) => ({ name: 'Replay', options }),
    thirdPartyErrorFilterIntegration: (options: unknown) => ({ name: 'ThirdPartyErrorFilter', options })
  } as unknown as typeof import('@sentry/nuxt')

  it('does not opt in to default PII collection', () => {
    const options = buildSentryClientInitOptions({
      dsn: 'https://example.com/1',
      Sentry: mockSentry
    }) as Record<string, unknown>

    expect(options).not.toHaveProperty('sendDefaultPii')
  })

  it('identifies Safari native track menu errors', () => {
    expect(
      isSafariNativeTrackMenuError({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    function: 'sortedTrackListForMenu',
                    filename: '[native code]'
                  }
                ]
              }
            }
          ]
        }
      })
    ).toBe(true)
  })

  it('does not match unrelated native errors', () => {
    expect(
      isSafariNativeTrackMenuError({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    function: 'webkitEnterFullscreen',
                    filename: '[native code]'
                  }
                ]
              }
            }
          ]
        }
      })
    ).toBe(false)
  })

  describe('ignoreErrors configuration', () => {
    function matchesIgnoreErrors(message: string): boolean {
      return ignoreErrors.some((pattern) => {
        if (typeof pattern === 'string') {
          return message.includes(pattern)
        }
        return pattern.test(message)
      })
    }

    it('matches generic network fetch failure messages', () => {
      expect(matchesIgnoreErrors('TypeError: Failed to fetch')).toBe(true)
      expect(matchesIgnoreErrors('Failed to fetch')).toBe(true)
      expect(matchesIgnoreErrors('TypeError: Load failed')).toBe(true)
    })

    it('does not match dynamic module import failures so they reach beforeSend', () => {
      expect(
        matchesIgnoreErrors('TypeError: Failed to fetch dynamically imported module: https://r34.app/_nuxt/entry.js')
      ).toBe(false)
      expect(matchesIgnoreErrors('Failed to fetch dynamically imported module: https://r34.app/_nuxt/index.js')).toBe(
        false
      )
    })
  })

  describe('isUnknownOrExtensionError', () => {
    it('identifies events with no message and no exception value as unknown', () => {
      expect(isUnknownOrExtensionError({})).toBe(true)
      expect(isUnknownOrExtensionError({ message: '' })).toBe(true)
      expect(isUnknownOrExtensionError({ message: '<unknown>' })).toBe(true)
      expect(isUnknownOrExtensionError({ message: 'Script error.' })).toBe(true)
    })

    it('identifies exception with <unknown> value or Script error.', () => {
      expect(
        isUnknownOrExtensionError({
          exception: {
            values: [{ value: '<unknown>', type: '<unknown>' }]
          }
        })
      ).toBe(true)

      expect(
        isUnknownOrExtensionError({
          exception: {
            values: [{ value: 'Script error.', type: 'Error' }]
          }
        })
      ).toBe(true)
    })

    it('retains real application exceptions', () => {
      expect(
        isUnknownOrExtensionError({
          exception: {
            values: [{ value: 'Cannot read properties of undefined', type: 'TypeError' }]
          }
        })
      ).toBe(false)
    })
  })

  describe('isChunkLoadError', () => {
    it('identifies dynamic chunk fetch failures across browsers', () => {
      expect(
        isChunkLoadError({
          exception: {
            values: [{ value: 'TypeError: Failed to fetch dynamically imported module: https://r34.app/_nuxt/abc.js' }]
          }
        })
      ).toBe(true)

      expect(
        isChunkLoadError({
          exception: {
            values: [{ value: 'TypeError: Importing a module script failed.' }]
          }
        })
      ).toBe(true)

      expect(
        isChunkLoadError({
          exception: {
            values: [{ value: 'error loading dynamically imported module: https://r34.app/_nuxt/xyz.js' }]
          }
        })
      ).toBe(true)
    })

    it('identifies dynamic chunk failures from event.message or later exception values', () => {
      expect(
        isChunkLoadError({
          message: 'Failed to fetch dynamically imported module: https://r34.app/_nuxt/chunk.js'
        })
      ).toBe(true)

      expect(
        isChunkLoadError({
          exception: {
            values: [
              { value: 'WrapperError: failed to load route', type: 'Error' },
              {
                value: 'Failed to fetch dynamically imported module: https://r34.app/_nuxt/chunk.js',
                type: 'TypeError'
              }
            ]
          }
        })
      ).toBe(true)

      expect(
        isChunkLoadError({
          exception: {
            values: [{ value: 'Unknown', type: 'ChunkLoadError: loading chunk 42 failed' }]
          }
        })
      ).toBe(true)
    })

    it('does not match normal application errors', () => {
      expect(
        isChunkLoadError({
          exception: {
            values: [{ value: 'TypeError: Cannot read properties of null' }]
          }
        })
      ).toBe(false)
    })
  })

  describe('beforeSend filtering and chunk downsampling', () => {
    it('drops unknown cross-origin extension errors', () => {
      const options = buildSentryClientInitOptions({
        dsn: 'https://example.com/1',
        Sentry: mockSentry
      })

      const beforeSend = options.beforeSend as (event: Sentry.Event) => Sentry.ErrorEvent | null

      const result = beforeSend({
        message: '<unknown>'
      })

      expect(result).toBeNull()
    })

    it('samples chunk load errors when sample rate is met and tags the event', () => {
      const options = buildSentryClientInitOptions({
        dsn: 'https://example.com/1',
        Sentry: mockSentry,
        chunkErrorSampleRate: 1.0 // 100% sample rate for test
      })

      const beforeSend = options.beforeSend as (event: Sentry.Event) => Sentry.ErrorEvent | null

      const event: Sentry.Event = {
        exception: {
          values: [{ value: 'Failed to fetch dynamically imported module: https://r34.app/_nuxt/chunk.js' }]
        },
        tags: {}
      }

      const result = beforeSend(event)

      expect(result).not.toBeNull()
      expect(result?.tags).toMatchObject({
        sampled_chunk_error: 'true',
        sample_rate: '1'
      })
    })

    it('drops chunk load errors when not sampled', () => {
      const options = buildSentryClientInitOptions({
        dsn: 'https://example.com/1',
        Sentry: mockSentry,
        chunkErrorSampleRate: 0.0 // 0% sample rate for test
      })

      const beforeSend = options.beforeSend as (event: Sentry.Event) => Sentry.ErrorEvent | null

      const event: Sentry.Event = {
        exception: {
          values: [{ value: 'Failed to fetch dynamically imported module: https://r34.app/_nuxt/chunk.js' }]
        }
      }

      const result = beforeSend(event)

      expect(result).toBeNull()
    })
  })

  describe('sign-in code scrubbing', () => {
    const link = 'https://r34.app/premium/sign-in?otpId=abc123&otp=123456&utm=x'

    it('wires the scrubber into breadcrumbs, events and replay', () => {
      const options = buildSentryClientInitOptions({ dsn: 'https://example.com/1', Sentry: mockSentry })
      const integrations = (options.integrations as (defaults: unknown[]) => { name: string; options?: unknown }[])([])

      expect(options.beforeBreadcrumb).toBe(scrubDeep)
      expect(integrations.map((integration) => integration.name)).toContain('ScrubSignInCode')
      expect(integrations.find((integration) => integration.name === 'Replay')?.options).toMatchObject({
        beforeAddRecordingEvent: scrubDeep
      })
    })

    it('removes the code and the license key from every field, without touching the original', () => {
      const extra: Record<string, unknown> = { href: link, '%6Cicense': 'SHOP2-ENC-FIELD' }
      extra.self = extra
      const event = {
        extra,
        transaction: '/premium/sign-in?otpId=abc123&otp=123456',
        request: {
          url: link,
          query_string: [
            ['otpId', 'abc123'],
            ['otp', '123456'],
            ['%6Cicense', 'SHOP2-ENC-PAIR'],
            ['utm', 'x']
          ]
        },
        urls: [
          'https://r34.app/premium/sign-in#otpId=abc123&otp=123456',
          'https://r34.app/premium/sign-in?%6FtpId=enc-id&%6Ftp=654321',
          'https://r34.app/premium/sign-in?%6Cicense=SHOP2-ENC',
          'https://r34.app/premium/sign-in?license=SHOP2-KEY'
        ],
        breadcrumbs: [{ category: 'navigation', data: { from: link, to: '/premium/sign-in', otp: '999999' } }],
        contexts: { trace: { data: { 'http.target': '/premium/sign-in?otpId=abc123&otp=123456' } } }
      }

      const scrubbed = scrubDeep(event as unknown as Sentry.Event)

      // The cycle is kept, so compare without it
      const serialized = JSON.stringify(scrubbed, (key, value) => (key === 'self' ? undefined : value))
      for (const secret of [
        '123456',
        '654321',
        '999999',
        'abc123',
        'enc-id',
        'SHOP2-KEY',
        'SHOP2-ENC',
        'SHOP2-ENC-FIELD',
        'SHOP2-ENC-PAIR'
      ]) {
        expect(serialized).not.toContain(secret)
      }
      expect(serialized).toContain('utm')
      expect(extra.href).toBe(link)
      expect(extra['%6Cicense']).toBe('SHOP2-ENC-FIELD')
    })

    it('scrubs account email query params and fields from checkout URLs and replay data', () => {
      const checkout =
        'https://refinedsoft.sell.app/product/premium-lifetime?coupon=NEW-YEAR&email=member%2Btag%40example.test'
      const event = {
        extra: {
          href: checkout,
          email: 'member+tag@example.test',
          encodedUrl: 'https://refinedsoft.sell.app/product/premium-lifetime?%65mail=member%2Btag%40example.test'
        },
        breadcrumbs: [{ category: 'ui.click', data: { href: checkout } }],
        replayNode: { tagName: 'a', attributes: { href: checkout } }
      }

      const scrubbed = scrubDeep(event)
      const serialized = JSON.stringify(scrubbed)

      expect(serialized).not.toContain('member+tag@example.test')
      expect(serialized).not.toContain('member%2Btag')
      expect(serialized).toContain('coupon=NEW-YEAR')
      expect(event.extra.href).toBe(checkout)
    })
  })
})

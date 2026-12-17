import { describe, expect, it } from 'vitest'
import type * as Sentry from '@sentry/nuxt'
import {
  buildSentryClientInitOptions,
  ignoreErrors,
  isChunkLoadError,
  isSafariNativeTrackMenuError,
  isUnknownOrExtensionError,
  scrubRecordingEvent
} from '../../sentry.client.options'
import { hasSignInCodeInUrl, scrubBreadcrumb, scrubEvent, scrubSignInCode } from '../../app/assets/js/sign-in-code'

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
    const fragmentLink = 'https://r34.app/premium/sign-in#otpId=abc123&otp=123456'

    it('wires the scrubbers into breadcrumbs, events and replay', () => {
      const options = buildSentryClientInitOptions({ dsn: 'https://example.com/1', Sentry: mockSentry })
      const integrations = (options.integrations as (defaults: unknown[]) => { name: string; options?: unknown }[])([])

      expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb)
      expect(integrations.map((integration) => integration.name)).toContain('ScrubSignInCode')
      expect(integrations.find((integration) => integration.name === 'Replay')?.options).toMatchObject({
        beforeAddRecordingEvent: scrubRecordingEvent
      })
    })

    it('removes the code from navigation and fetch breadcrumbs', () => {
      const navigation = scrubBreadcrumb({ category: 'navigation', data: { from: link, to: '/premium/sign-in' } })
      const fetch = scrubBreadcrumb({ category: 'fetch', data: { url: fragmentLink } })

      expect(navigation.data?.from).toBe('https://r34.app/premium/sign-in?otpId=[Filtered]&otp=[Filtered]&utm=x')
      expect(fetch.data?.url).toBe('https://r34.app/premium/sign-in#otpId=[Filtered]&otp=[Filtered]')
    })

    it('removes the code from request URLs, query strings, replay URLs and spans', () => {
      const event = scrubEvent({
        transaction: '/premium/sign-in?otpId=abc123&otp=123456',
        request: { url: link, query_string: 'otpId=abc123&otp=123456' },
        exception: { values: [{ type: 'Error', value: `Navigation aborted from "${link}"` }] },
        urls: [fragmentLink],
        breadcrumbs: [{ category: 'navigation', data: { from: link } }],
        spans: [{ description: link, data: { 'http.url': link } }]
      } as unknown as Sentry.Event)

      const serialized = JSON.stringify(event)
      expect(serialized).not.toContain('123456')
      expect(serialized).not.toContain('abc123')
      expect(serialized).toContain('utm=x')
    })

    it('removes the code from server request spans', () => {
      const event = scrubEvent({
        transaction: 'GET /premium/sign-in',
        contexts: {
          trace: {
            data: { 'http.target': '/premium/sign-in?otpId=abc123&otp=123456', 'url.query': 'otpId=abc123&otp=123456' }
          }
        }
      } as unknown as Sentry.Event)

      expect(event.contexts?.trace?.data).toEqual({
        'http.target': '/premium/sign-in?otpId=[Filtered]&otp=[Filtered]',
        'url.query': 'otpId=[Filtered]&otp=[Filtered]'
      })
    })

    it('removes the code from replay performance and navigation spans', () => {
      const span = scrubRecordingEvent({ type: 5, data: { payload: { description: fragmentLink } } })
      const navigation = scrubRecordingEvent({
        type: 5,
        data: { payload: { description: '/premium/sign-in', data: { previous: link } } }
      })

      expect(JSON.stringify([span, navigation])).not.toContain('123456')
    })

    it('removes the code when the parameter names are percent-encoded', () => {
      const encoded = 'https://r34.app/premium/sign-in#%6ftpId=abc123&%6F%74%70=123456'

      expect(scrubSignInCode(encoded)).toBe('https://r34.app/premium/sign-in#%6ftpId=[Filtered]&%6F%74%70=[Filtered]')
      expect(hasSignInCodeInUrl(encoded)).toBe(true)
      expect(hasSignInCodeInUrl('https://r34.app/premium/sign-in?ot%70%49%64=abc123')).toBe(true)
      // Either case of an encoded letter, like the plain ones
      expect(scrubSignInCode('?%4F%54%50%69%44=abc123')).toBe('?%4F%54%50%69%44=[Filtered]')
      expect(hasSignInCodeInUrl('https://r34.app/premium/sign-in?utm=x')).toBe(false)
    })

    it('removes the code from the route-relative path Matomo gets', () => {
      expect(scrubSignInCode('/premium/sign-in#otpId=abc123&otp=123456')).toBe(
        '/premium/sign-in#otpId=[Filtered]&otp=[Filtered]'
      )
    })

    it('removes the code from parsed queries, whatever holds the value', () => {
      const scrubbed = scrubEvent({
        extra: { query: { otpId: ['abc123'], otp: ['123456', '654321'] } },
        request: {
          query_string: [
            ['otpId', 'abc123'],
            ['otp', '123456']
          ]
        }
      } as unknown as Sentry.Event)

      const serialized = JSON.stringify(scrubbed)
      expect(serialized).not.toContain('123456')
      expect(serialized).not.toContain('654321')
      expect(serialized).not.toContain('abc123')
    })

    it('filters the license key of a ?license= link, however its name is encoded', () => {
      for (const name of ['license', '%6cicense', '%4C%49%43%45%4E%53%45', 'lic%65ns%65']) {
        const link = `https://r34.app/premium/sign-in?${name}=SHOP2-TEST-KEY`

        expect(scrubSignInCode(link)).toBe(`https://r34.app/premium/sign-in?${name}=[Filtered]`)
        expect(hasSignInCodeInUrl(link)).toBe(true)
      }

      expect(scrubSignInCode('?licensed=1')).toBe('?licensed=1')
    })

    it('filters the code in a router path too, as analytics gets it', () => {
      expect(scrubSignInCode('/de/premium/sign-in?ref=mail#otpId=abc123&otp=123456')).toBe(
        '/de/premium/sign-in?ref=mail#otpId=[Filtered]&otp=[Filtered]'
      )
    })

    it('removes the code from every field of an event, without touching the original', () => {
      const extra: Record<string, unknown> = { href: link, query: { otpId: 'abc123', otp: '123456' } }
      extra.self = extra
      const event = {
        extra,
        tags: { url: fragmentLink },
        contexts: { page: { referrer: link } },
        exception: {
          values: [
            {
              type: 'Error',
              mechanism: { type: 'generic', data: { url: link } },
              stacktrace: { frames: [{ filename: link, abs_path: fragmentLink }] }
            }
          ]
        }
      }

      const scrubbed = scrubEvent(event as unknown as Sentry.Event)

      // The cycle is kept, so compare without it
      const serialized = JSON.stringify(scrubbed, (key, value) => (key === 'self' ? undefined : value))
      expect(serialized).not.toContain('123456')
      expect(serialized).not.toContain('abc123')
      expect(extra.href).toBe(link)
      expect(extra.query).toEqual({ otpId: 'abc123', otp: '123456' })
      expect(event.tags.url).toBe(fragmentLink)
      expect(event.contexts.page.referrer).toBe(link)
    })
  })
})

import type * as Sentry from '@sentry/nuxt'

/**
 * Query and fragment parameters that carry the emailed sign-in code (`?otpId=…&otp=…` or `#otpId=…&otp=…`), or the
 * license key of an older `?license=` link, also in a bare query string (`otpId=…&otp=…`, OpenTelemetry's
 * `url.query`). Letters of the names may be percent-encoded (`%6FtpId`), in either case: `URLSearchParams` reads those
 * too.
 */
const codeName = '(?:o|%[46]f)(?:t|%[57]4)(?:p|%[57]0)'
const idSuffix = '(?:i|%[46]9)(?:d|%[46]4)'
const licenseName = '(?:l|%[46]c)(?:i|%[46]9)(?:c|%[46]3)(?:e|%[46]5)(?:n|%[46]e)(?:s|%[57]3)(?:e|%[46]5)'

const signInCodeParam = new RegExp(`((?:^|[?&#])(?:${codeName}(?:${idSuffix})?|${licenseName})=)[^&#\\s"']*`, 'gi')

const signInSecretParam = new RegExp(`(?:^|[?&#])(?:${codeName}${idSuffix}|${licenseName})=`, 'i')

/** Whether a URL still carries a sign-in code or license key. */
export function hasSignInCodeInUrl(url: string) {
  return signInSecretParam.test(url)
}

/** Replaces sign-in code values in any URL or text, so they never reach Sentry or analytics. */
export function scrubSignInCode(text: string): string {
  return text.replace(signInCodeParam, '$1[Filtered]')
}

const isCodeName = (name: unknown) => name === 'otp' || name === 'otpId' || name === 'license'

/**
 * Scrubs every string of a Sentry event, breadcrumb or replay payload: a URL can end up in any field. Returns a copy,
 * so objects the app still holds stay as they are.
 */
export function scrubDeep<T>(value: T, copies = new Map<object, unknown>()): T {
  if (typeof value === 'string') {
    return scrubSignInCode(value) as T
  }

  const isArray = Array.isArray(value)

  // A query as `[name, value]` pairs (Sentry's `query_string` allows that)
  if (isArray && value.length === 2 && isCodeName(value[0])) {
    return [value[0], '[Filtered]'] as T
  }

  if (!isArray && Object.prototype.toString.call(value) !== '[object Object]') {
    return value
  }

  const source = value as Record<string, unknown>
  const known = copies.get(source)

  if (known) {
    return known as T
  }

  const copy = (isArray ? [] : {}) as Record<string, unknown>
  copies.set(source, copy)

  for (const [key, entry] of Object.entries(source)) {
    // A parsed query (`{ otpId, otp }`) has the bare value, or a list of values when a name repeats
    copy[key] = isCodeName(key) && entry ? '[Filtered]' : scrubDeep(entry, copies)
  }

  return copy as T
}

export function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  return scrubDeep(breadcrumb)
}

export function scrubEvent<T extends Sentry.Event>(event: T): T {
  return scrubDeep(event)
}

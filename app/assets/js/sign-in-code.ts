/** The emailed sign-in code (`?otpId=…&otp=…` or `#otpId=…&otp=…`) and the key of an old `?license=` link. */
const signInParam = /((?:^|[?&#])(?:otpId|otp|license)=)[^&#\s"']*/gi

/** Whether a URL still carries a sign-in code or license key. */
export function hasSignInCodeInUrl(url: string) {
  return /(?:^|[?&#])(?:otpId|license)=/i.test(url)
}

/** Replaces sign-in code values in any URL or text, so they never reach Sentry or analytics. */
export function scrubSignInCode(text: string): string {
  return text.replace(signInParam, '$1[Filtered]')
}

function scrub<T>(value: T, copies: Map<object, unknown>): T {
  if (typeof value === 'string') {
    return scrubSignInCode(value) as T
  }

  const isArray = Array.isArray(value)

  if (!isArray && Object.prototype.toString.call(value) !== '[object Object]') {
    return value
  }

  const known = copies.get(value as object)

  if (known) {
    return known as T
  }

  const copy = (isArray ? [] : {}) as Record<string, unknown>
  copies.set(value as object, copy)

  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    copy[key] = scrub(entry, copies)
  }

  return copy as T
}

/** Scrubs every string of a Sentry event, breadcrumb or replay event (a URL can end up in any field), on a copy. */
export function scrubDeep<T>(value: T): T {
  return scrub(value, new Map())
}

const signInParam = /((?:^|[?&#])(?:otpId|otp|license)=)[^&#\s"']*/gi

export const hasSignInCodeInUrl = (url: string) => /(?:^|[?&#])(?:otpId|license)=/i.test(url)

export const scrubSignInCode = (text: string) => text.replace(signInParam, '$1[Filtered]')

function scrub<T>(value: T, copies: Map<object, unknown>): T {
  if (typeof value === 'string') return scrubSignInCode(value) as T

  const isArray = Array.isArray(value)
  if (!isArray && Object.prototype.toString.call(value) !== '[object Object]') return value

  const known = copies.get(value as object)
  if (known) return known as T

  const copy = (isArray ? [] : {}) as Record<string, unknown>
  copies.set(value as object, copy)
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    copy[key] = scrub(entry, copies)
  }

  return copy as T
}

export const scrubDeep = <T>(value: T): T => scrub(value, new Map())

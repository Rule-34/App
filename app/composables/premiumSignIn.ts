export const premiumLastEmailKey = 'premium-last-email'
export const premiumLastMethodKey = 'premium-last-method'
export const premiumPendingOtpKey = 'premium-otp-pending'
export const premiumSignedOutKey = 'premium-signed-out-at'

export type PremiumLoginMethod = 'otp' | 'link' | 'key'

export const normalizeEmail = (value: string) => value.trim().toLowerCase()

export function safeLocalStorageGet(key: string) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function safeLocalStorageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Private mode can refuse storage
  }
}

export function completePremiumSignIn(email: unknown, method: PremiumLoginMethod) {
  safeLocalStorageSet(premiumLastMethodKey, method)

  if (typeof email === 'string' && email) {
    safeLocalStorageSet(premiumLastEmailKey, normalizeEmail(email))
  }
}

export function forgetPremiumSignIn() {
  try {
    window.localStorage.removeItem(premiumLastEmailKey)
    window.localStorage.removeItem(premiumLastMethodKey)
    window.sessionStorage.removeItem(premiumPendingOtpKey)
    window.localStorage.setItem(premiumSignedOutKey, String(Date.now()))
  } catch {
    // Private mode can refuse storage
  }
}

export function firstQueryString(value: unknown) {
  const first = Array.isArray(value) ? value[0] : value

  return typeof first === 'string' ? first : ''
}

type RouteLike = { query: Record<string, unknown>; hash: string }

export function readSignInCodeLink(route: RouteLike) {
  const hash = new URLSearchParams(route.hash.replace(/^#/, ''))
  const otpId = hash.get('otpId') || firstQueryString(route.query.otpId)
  const otp = hash.get('otp') || firstQueryString(route.query.otp)

  return otpId && otp ? { otpId, otp } : null
}

export function hasSignInCodeLink(route: RouteLike) {
  return Boolean(route.query.otpId) || new URLSearchParams(route.hash.replace(/^#/, '')).has('otpId')
}

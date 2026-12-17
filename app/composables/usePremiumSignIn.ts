/** localStorage: the address of the last successful sign-in, prefilled after mount. Never sent anywhere. */
export const premiumLastEmailKey = 'premium-last-email'

/** localStorage: how this browser last signed in. The dashboard asks key users to try their email. */
export const premiumLastMethodKey = 'premium-last-method'

/** sessionStorage: the code step of a sign-in in progress (email and code id), so a tab reload keeps it. */
export const premiumPendingOtpKey = 'premium-otp-pending'

/** localStorage: when this browser last signed out. A code step stored in another tab before then is dropped. */
export const premiumSignedOutKey = 'premium-signed-out-at'

/** Mirrors the `login_events.method` select in PocketBase. */
export type PremiumLoginMethod = 'otp' | 'link' | 'key'

/** Emails are case-insensitive everywhere (the PocketBase email index is NOCASE). */
export function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

const domainTypos: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'yaho.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'icloud.con': 'icloud.com',
  'iclod.com': 'icloud.com'
}

/** "Did you mean …?" for a few common domain typos. */
export function suggestEmail(value: string) {
  const at = value.lastIndexOf('@')

  if (at < 1) {
    return null
  }

  const domain = value.slice(at + 1)
  // Own keys only: `me@constructor` is not a typo
  const fixedDomain = Object.prototype.hasOwnProperty.call(domainTypos, domain) ? domainTypos[domain] : undefined

  return fixedDomain ? `${value.slice(0, at + 1)}${fixedDomain}` : null
}

export function safeLocalStorageGet(key: string) {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeLocalStorageSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Private mode can refuse storage
  }
}

export function forgetPremiumSignIn() {
  try {
    window.localStorage.removeItem(premiumLastEmailKey)
    window.localStorage.removeItem(premiumLastMethodKey)
    window.sessionStorage.removeItem(premiumPendingOtpKey)
    // Also tells the other open tabs (`storage` event), which still hold their own
    window.localStorage.setItem(premiumSignedOutKey, String(Date.now()))
  } catch {
    // Private mode can refuse storage
  }
}

type RouteLike = { query: Record<string, unknown>; hash: string }

function firstString(value: unknown) {
  const first = Array.isArray(value) ? value[0] : value

  return typeof first === 'string' ? first : ''
}

/**
 * The sign-in email's button opens `/premium/sign-in#otpId=…&otp=…`. The older `?otpId=…&otp=…` form keeps working
 * for emails sent before the template moved the code after `#` (a fragment never reaches servers or CDN logs).
 */
export function readSignInCodeLink(route: RouteLike) {
  const hash = new URLSearchParams(route.hash.replace(/^#/, ''))
  const otpId = hash.get('otpId') || firstString(route.query.otpId)
  const otp = hash.get('otp') || firstString(route.query.otp)

  return otpId && otp ? { otpId, otp } : null
}

export function hasSignInCodeLink(route: RouteLike) {
  return Boolean(route.query.otpId) || new URLSearchParams(route.hash.replace(/^#/, '')).has('otpId')
}

export default function usePremiumSignIn() {
  const { $pocketBase } = useNuxtApp()

  /**
   * Remembers the sign-in on this device. `login_events` (who can already sign in by email before keys go away) is
   * recorded by PocketBase itself, in `pocketbase/pb_hooks/login_events.pb.js`.
   */
  function completeSignIn(method: PremiumLoginMethod) {
    const record = $pocketBase.authStore.record

    safeLocalStorageSet(premiumLastMethodKey, method)

    if (typeof record?.email === 'string' && record.email) {
      safeLocalStorageSet(premiumLastEmailKey, normalizeEmail(record.email))
    }
  }

  return { completeSignIn }
}

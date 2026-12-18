/** localStorage: the address of the last sign-in, prefilled after mount. Never sent anywhere. */
export const premiumLastEmailKey = 'premium-last-email'

/** sessionStorage: the code step of a sign-in in progress (email and code id), so a tab reload keeps it. */
export const premiumPendingOtpKey = 'premium-otp-pending'

/** Emails are case-insensitive everywhere (the PocketBase email index is NOCASE). */
export function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

const domainTypos = new Map([
  ['gmial.com', 'gmail.com'],
  ['gamil.com', 'gmail.com'],
  ['gmail.con', 'gmail.com'],
  ['hotmial.com', 'hotmail.com'],
  ['hotmail.con', 'hotmail.com'],
  ['outlook.con', 'outlook.com'],
  ['yahoo.con', 'yahoo.com']
])

/** "Did you mean …?" for a few common domain typos. */
export function suggestEmail(value: string) {
  const at = value.lastIndexOf('@')
  const fixedDomain = domainTypos.get(value.slice(at + 1))

  return at > 0 && fixedDomain ? `${value.slice(0, at + 1)}${fixedDomain}` : null
}

/** Storage can be refused (blocked cookies, quota): signing in works without it. */
export function tryStorage(action: () => void) {
  try {
    action()
  } catch {
    // Nothing to do
  }
}

/** Shared devices: the next person must not see this account's email prefilled. */
export function forgetPremiumSignIn() {
  tryStorage(() => {
    localStorage.removeItem(premiumLastEmailKey)
    sessionStorage.removeItem(premiumPendingOtpKey)
  })
}

type RouteLike = { query: Record<string, unknown>; hash: string }

function firstString(value: unknown) {
  const first = Array.isArray(value) ? value[0] : value

  return typeof first === 'string' ? first : ''
}

/**
 * The sign-in email's button opens `/premium/sign-in#otpId=…&otp=…` (a fragment never reaches servers or CDN logs).
 * The older `?otpId=…&otp=…` form keeps working for emails sent before the template moved the code after `#`.
 */
export function readSignInCodeLink(route: RouteLike) {
  const hash = new URLSearchParams(route.hash.replace(/^#/, ''))
  const otpId = hash.get('otpId') || firstString(route.query.otpId)
  const otp = hash.get('otp') || firstString(route.query.otp)

  return otpId && otp ? { otpId, otp } : null
}

/** localStorage: the address of the last successful sign-in, prefilled after mount. Never sent anywhere. */
export const premiumLastEmailKey = 'premium-last-email'

/** localStorage: how this browser last signed in. The dashboard asks key users to try their email. */
export const premiumLastMethodKey = 'premium-last-method'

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

  const fixedDomain = domainTypos[value.slice(at + 1)]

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
  } catch {
    // Private mode can refuse storage
  }
}

export default function usePremiumSignIn() {
  const { $pocketBase } = useNuxtApp()

  /**
   * Remembers the sign-in on this device and records the first use of each method in `login_events`, which tells us
   * who can already sign in by email before keys go away. Best effort: it never blocks or fails a sign-in.
   */
  async function completeSignIn(method: PremiumLoginMethod) {
    const record = $pocketBase.authStore.record

    safeLocalStorageSet(premiumLastMethodKey, method)

    if (typeof record?.email === 'string' && record.email) {
      safeLocalStorageSet(premiumLastEmailKey, normalizeEmail(record.email))
    }

    if (!record?.id) {
      return
    }

    // One row per user and method (unique index), so a repeat answers 400; ignore it.
    // `keepalive` lets the request finish while the page reloads into the dashboard.
    const write = $pocketBase
      .collection('login_events')
      .create({ user: record.id, method }, { requestKey: null, keepalive: true })
      .catch(() => undefined)

    await Promise.race([write, new Promise((resolve) => setTimeout(resolve, 500))])
  }

  return { completeSignIn }
}

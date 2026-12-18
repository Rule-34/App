import { useStorage, type Serializer } from '@vueuse/core'
import type { LocationQuery } from 'vue-router'
import { getSingleQueryValue } from '~/assets/js/RouterHelper'

export const premiumSignedOutKey = 'premium-signed-out-at'

export type PremiumLoginMethod = 'otp' | 'link' | 'key'
export type PendingOtp = { email: string; otpId: string; sentAt: number }

export const normalizeEmail = (value: string) => value.trim().toLowerCase()

const storageOptions = { writeDefaults: false, initOnMounted: true, flush: 'sync' as const, onError: () => {} }
const pendingOtpSerializer: Serializer<PendingOtp | null> = {
  read(raw) {
    const value = JSON.parse(raw) as PendingOtp | null
    return value && typeof value.otpId === 'string' && typeof value.email === 'string' ? value : null
  },
  write: JSON.stringify
}

function getSessionStorage() {
  try {
    return import.meta.client ? window.sessionStorage : undefined
  } catch {
    return undefined
  }
}

export function usePremiumSignInStorage() {
  const lastEmail = useStorage<string | null>('premium-last-email', null, undefined, storageOptions)
  const lastMethod = useStorage<PremiumLoginMethod | null>('premium-last-method', null, undefined, storageOptions)
  const signedOutAt = useStorage<number>(premiumSignedOutKey, 0, undefined, storageOptions)
  const session = getSessionStorage()
  const pendingOtp = session
    ? useStorage<PendingOtp | null>('premium-otp-pending', null, session, {
        ...storageOptions,
        shallow: true,
        serializer: pendingOtpSerializer
      })
    : shallowRef<PendingOtp | null>(null)

  function completeSignIn(email: unknown, method: PremiumLoginMethod) {
    lastMethod.value = method

    if (typeof email === 'string' && email) {
      lastEmail.value = normalizeEmail(email)
    }
  }

  function forgetSignIn() {
    lastEmail.value = null
    lastMethod.value = null
    pendingOtp.value = null
    signedOutAt.value = Date.now()
  }

  return { lastEmail, lastMethod, signedOutAt, pendingOtp, completeSignIn, forgetSignIn }
}

type RouteLike = { query: LocationQuery; hash: string }

export function readSignInCodeLink(route: RouteLike) {
  const hash = new URLSearchParams(route.hash.replace(/^#/, ''))
  const otpId = hash.get('otpId') || getSingleQueryValue(route.query.otpId)
  const otp = hash.get('otp') || getSingleQueryValue(route.query.otp)

  return otpId && otp ? { otpId, otp } : null
}

export function hasSignInCodeLink(route: RouteLike) {
  return Boolean(route.query.otpId) || new URLSearchParams(route.hash.replace(/^#/, '')).has('otpId')
}

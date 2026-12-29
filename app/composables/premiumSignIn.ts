import { useStorage, type Serializer } from '@vueuse/core'
import type { LocationQuery } from 'vue-router'
import { getSingleQueryValue } from '~/assets/js/RouterHelper'

export type PendingOtp = { email: string; otpId: string; sentAt: number }

export const normalizeEmail = (value: string) => value.trim().toLowerCase()

const storageOptions = {
  writeDefaults: false,
  initOnMounted: true,
  listenToStorageChanges: false,
  flush: 'sync' as const,
  onError: () => {}
}

const pendingOtpSerializer: Serializer<PendingOtp | null> = {
  read(raw) {
    const value = JSON.parse(raw) as PendingOtp | null
    return value && typeof value.otpId === 'string' && typeof value.email === 'string' ? value : null
  },
  write: JSON.stringify
}

export function getStorage(kind: 'localStorage' | 'sessionStorage') {
  try {
    return import.meta.client ? window[kind] : undefined
  } catch {
    return undefined
  }
}

export function usePremiumSignInStorage() {
  const local = getStorage('localStorage')
  const session = getStorage('sessionStorage')

  const lastEmail = local
    ? useStorage<string | null>('premium-last-email', null, local, storageOptions)
    : ref<string | null>(null)
  const pendingOtp = session
    ? useStorage<PendingOtp | null>('premium-otp-pending', null, session, {
        ...storageOptions,
        shallow: true,
        serializer: pendingOtpSerializer
      })
    : shallowRef<PendingOtp | null>(null)

  function rememberEmail(email: unknown) {
    if (typeof email === 'string' && email) {
      lastEmail.value = normalizeEmail(email)
    }
  }

  function forgetSignIn() {
    lastEmail.value = null
    pendingOtp.value = null
  }

  return { lastEmail, pendingOtp, rememberEmail, forgetSignIn }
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

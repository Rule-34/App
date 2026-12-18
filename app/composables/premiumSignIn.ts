export const premiumLastEmailKey = 'premium-last-email'
export const premiumPendingOtpKey = 'premium-otp-pending'

export function forgetPremiumSignIn() {
  localStorage.removeItem(premiumLastEmailKey)
  sessionStorage.removeItem(premiumPendingOtpKey)
}

function firstString(value: unknown) {
  const first = Array.isArray(value) ? value[0] : value

  return typeof first === 'string' ? first : ''
}

export function readSignInCodeLink(route: { query: Record<string, unknown>; hash: string }) {
  const hash = new URLSearchParams(route.hash.replace(/^#/, ''))
  const otpId = hash.get('otpId') || firstString(route.query.otpId)
  const otp = hash.get('otp') || firstString(route.query.otp)

  return otpId && otp ? { otpId, otp } : null
}

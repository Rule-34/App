import * as Sentry from '@sentry/nuxt'
import { scrubBreadcrumb, scrubEvent } from './app/assets/js/sign-in-code'

// `useRuntimeConfig()` is not available here (this file must run before Nuxt boots).
const dsn = process.env.SENTRY_DSN || process.env.NUXT_PUBLIC_SENTRY_DSN

if (dsn) {
  Sentry.init({
    enabled: process.env.NODE_ENV === 'production',
    dsn,
    tracesSampleRate: 0.2,
    // Links in the old `?otpId=…&otp=…` form reach the server: keep the code out of errors and request traces
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
    transportOptions: { keepAlive: true }
  })
}

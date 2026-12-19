/// <reference path="../pb_data/types.d.ts" />

// Email-code sign-in hardening. The logic and the limits are in `otp_guard.js`.

// Caps code tries per code id and per account across all IPs, before PocketBase checks the code, and limits request-otp
// to JSON and form bodies. This middleware runs on every route, so it checks the route inline first: only the two code
// routes load `otp_guard.js`, and a missing or broken file fails those alone, never key sign-in, superuser calls or
// realtime.
routerUse((e) => {
  const route =
    e.request.method === 'POST' && /^\/api\/collections\/[^/]+\/(auth-with-otp|request-otp)$/.exec(e.request.url.path)

  if (!route) {
    return e.next()
  }

  const guard = require(`${__hooks}/otp_guard.js`)

  return route[1] === 'request-otp' ? guard.guardRequestOTP(e) : guard.guardAuthWithOTP(e)
})

// Unknown emails get a remembered dummy id, so their tries are limited exactly like real ones
onRecordRequestOTPRequest((e) => require(`${__hooks}/otp_guard.js`).answerUnknownEmail(e), 'users')

// PocketBase deletes a code whose email fails to send, and only real accounts have codes: the id would stop counting
// toward the limits and the 10-code reuse, unlike an unknown email's. Keep the code (nobody received it; it expires).
onMailerRecordOTPSend((e) => {
  try {
    e.next()
  } catch (error) {
    $app.logger().error('Failed to send OTP email', 'error', String(error), 'otpId', e.meta.otpId)
  }
}, 'users')

// A code signs in once, and the first code sign-in of an unverified account must not replace its license key
onRecordAuthWithOTPRequest((e) => require(`${__hooks}/otp_guard.js`).acceptCode(e), 'users')

cronAdd('otpGuardCleanup', '*/10 * * * *', () => require(`${__hooks}/otp_guard.js`).cleanup())

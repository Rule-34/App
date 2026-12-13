/// <reference path="../pb_data/types.d.ts" />

// Email-code sign-in hardening. The logic and the limits are in `otp_guard.js`.

// Caps code tries per code id and per account across all IPs, before PocketBase checks the code. This middleware runs
// on every route, so it checks the route inline first: only auth-with-otp loads `otp_guard.js`, and a missing or
// broken file fails that route alone, never key sign-in, superuser calls or realtime.
routerUse((e) => {
  if (e.request.method !== 'POST' || !/^\/api\/collections\/[^/]+\/auth-with-otp$/.test(e.request.url.path)) {
    return e.next()
  }

  return require(`${__hooks}/otp_guard.js`).guardAuthWithOTP(e)
})

// Unknown emails get a remembered dummy id, so their tries are limited exactly like real ones
onRecordRequestOTPRequest((e) => require(`${__hooks}/otp_guard.js`).answerUnknownEmail(e), 'users')

// The first code sign-in of an unverified account must not replace its license key
onRecordAuthWithOTPRequest((e) => require(`${__hooks}/otp_guard.js`).keepLicenseKey(e), 'users')

cronAdd('otpGuardCleanup', '*/10 * * * *', () => require(`${__hooks}/otp_guard.js`).cleanup())

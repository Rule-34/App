/// <reference path="../pb_data/types.d.ts" />

/**
 * Shared code for `otp_guard.pb.js`. PocketBase runs every hook handler in its own VM, so handlers can't see this
 * file's scope; each one `require`s it.
 *
 * All counters live in `$app.store()` (memory). A restart clears them, which at worst gives an attacker one fresh
 * allowance per restart.
 */

/** Tries per code id, from all IPs together. The 6th try answers 429 and the code is dead. */
const CODE_LIMIT = 5
/** Longer than the OTP lifetime (10 min), so a dead code stays dead. */
const CODE_WINDOW_SECONDS = 3600

/**
 * Tries per account (or per unknown email) and IP. PocketBase's own limit is the same (5 per 180 s per account and
 * IP), but it only counts codes of real accounts, so its 429 revealed who has Premium. Counting the same way for
 * unknown emails, and never less than PocketBase does, means PocketBase's limit never decides alone.
 */
const ACCOUNT_IP_LIMIT = 5
const ACCOUNT_IP_WINDOW_SECONDS = 180

/** Tries per account (or per unknown email) from all IPs together: caps guessing from many IPs. */
const ACCOUNT_LIMIT = 10
const ACCOUNT_WINDOW_SECONDS = 3600

/** Matches PocketBase's dummy OTP id (`core.GenerateDefaultRandomId`). */
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const ID_LENGTH = 15
/** Dummy ids are remembered as long as a real OTP lives. */
const DUMMY_LIFETIME_SECONDS = 600

const PREFIX = 'otpguard:'
const AUTH_WITH_OTP_PATH = /^\/api\/collections\/[^/]+\/auth-with-otp$/

/** PocketBase's own message for its OTP rate limit, so both limits look the same. */
const TOO_MANY_MESSAGE = 'Too many attempts, please try again later with a new OTP.'

function nowSeconds() {
  return Math.floor(Date.now() / 1000)
}

function parseTimes(value) {
  if (typeof value !== 'string' || !value) {
    return []
  }

  try {
    const list = JSON.parse(value)

    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/**
 * Sliding window: allows the call when fewer than `limit` tries happened in the last `windowSeconds`, and records it.
 * `setFunc` holds the store lock, so parallel requests can't all slip through.
 */
function consume(key, limit, windowSeconds) {
  let allowed = false

  $app.store().setFunc(PREFIX + key, (old) => {
    const now = nowSeconds()
    const recent = parseTimes(old).filter((time) => now - time < windowSeconds)

    if (recent.length < limit) {
      recent.push(now)
      allowed = true
    }

    return JSON.stringify(recent)
  })

  return allowed
}

/**
 * Whom a live OTP id belongs to: the account for real codes, the email for the dummy ids of unknown emails. Expired,
 * used and made-up ids get `null`: PocketBase refuses them anyway, and no counter is created for them, so a flood of
 * made-up ids can't grow memory.
 */
function subjectOf(app, otpId) {
  try {
    const otp = app.findOTPById(otpId)
    const collection = app.findCollectionByNameOrId(otp.collectionRef())

    return otp.hasExpired(collection.otp.durationTime()) ? null : 'account:' + otp.recordRef()
  } catch {
    // Not a stored OTP
  }

  const dummy = $app.store().get(PREFIX + 'dummy:' + otpId)

  if (typeof dummy === 'string' && dummy) {
    const separator = dummy.indexOf('|')
    const sentAt = Number(dummy.slice(0, separator))

    if (nowSeconds() - sentAt < DUMMY_LIFETIME_SECONDS) {
      return 'email:' + dummy.slice(separator + 1)
    }
  }

  return null
}

/** Router middleware: runs before PocketBase's auth-with-otp handler. */
function guardAuthWithOTP(e) {
  if (e.request.method !== 'POST' || !AUTH_WITH_OTP_PATH.test(e.request.url.path)) {
    return e.next()
  }

  let otpId = ''

  try {
    const body = e.requestInfo().body

    otpId = typeof body.otpId === 'string' ? body.otpId : ''
  } catch {
    // PocketBase answers the unreadable body itself
  }

  if (!otpId || otpId.length > 255) {
    return e.next()
  }

  const subject = subjectOf(e.app, otpId)

  if (!subject) {
    return e.next()
  }

  if (
    !consume('code:' + otpId, CODE_LIMIT, CODE_WINDOW_SECONDS) ||
    !consume('ip:' + subject + ':' + e.realIP(), ACCOUNT_IP_LIMIT, ACCOUNT_IP_WINDOW_SECONDS) ||
    !consume(subject, ACCOUNT_LIMIT, ACCOUNT_WINDOW_SECONDS)
  ) {
    throw new TooManyRequestsError(TOO_MANY_MESSAGE)
  }

  return e.next()
}

/**
 * request-otp for an email without an account. PocketBase answers a random id it forgets; this answers the same kind
 * of id but remembers the email, so tries on it count exactly like tries on a real account's code.
 */
function answerUnknownEmail(e) {
  if (e.record) {
    return e.next()
  }

  const body = e.requestInfo().body
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const otpId = $security.randomStringWithAlphabet(ID_LENGTH, ID_ALPHABET)

  $app.store().set(PREFIX + 'dummy:' + otpId, nowSeconds() + '|' + email)

  return e.json(200, { otpId })
}

/**
 * PocketBase verifies an unverified account on its first code sign-in and then replaces its password, which is the
 * license key. Keys must keep working until they are retired, so verify the account here, without the new password.
 * Accounts are only created by provisioning (the users create rule is closed), so nobody can pre-register someone
 * else's email, which is what the password reset protects against.
 */
function keepLicenseKey(e) {
  const record = e.record
  const sentTo = e.otp ? e.otp.sentTo() : ''

  if (record && !record.verified() && sentTo && record.email() === sentTo) {
    record.setVerified(true)
    e.app.save(record)
  }

  return e.next()
}

/** Drops expired counters and dummy ids, so memory stays small. */
function cleanup() {
  const store = $app.store()
  const now = nowSeconds()

  for (const key of store.keys()) {
    if (typeof key !== 'string' || !key.startsWith(PREFIX)) {
      continue
    }

    const value = store.get(key)

    if (key.startsWith(PREFIX + 'dummy:')) {
      const sentAt = Number(String(value).split('|')[0])

      if (!(now - sentAt < DUMMY_LIFETIME_SECONDS)) {
        store.remove(key)
      }

      continue
    }

    const times = parseTimes(value)

    if (!times.length || now - Math.max(...times) >= CODE_WINDOW_SECONDS) {
      store.remove(key)
    }
  }
}

module.exports = {
  CODE_LIMIT,
  ACCOUNT_IP_LIMIT,
  ACCOUNT_LIMIT,
  guardAuthWithOTP,
  answerUnknownEmail,
  keepLicenseKey,
  cleanup
}

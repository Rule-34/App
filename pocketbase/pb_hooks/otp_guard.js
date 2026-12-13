/// <reference path="../pb_data/types.d.ts" />

/**
 * Shared code for `otp_guard.pb.js`. PocketBase runs every hook handler in its own VM, so handlers can't see this
 * file's scope; each one `require`s it.
 *
 * All counters live in `$app.store()` (memory). A restart clears them, which gives an attacker one fresh allowance per
 * restart. It also forgets the dummy ids: for ids issued in the 10 minutes before it, a real one still reaches 429 while
 * an unknown one stays at 400. Accepted, so nothing is persisted.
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
/** PocketBase reuses an account's newest code once it has this many live ones. */
const LIVE_CODE_LIMIT = 10

const PREFIX = 'otpguard:'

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

/**
 * Reads one body field with PocketBase's own binder, so JSON keys in any letter case and form bodies bind exactly as
 * they do for PocketBase's handler. `requestInfo().body` matches keys exactly, which let `OTPID` skip the guard.
 */
function bindField(e, name) {
  const form = new DynamicModel({ [name]: '' })

  try {
    e.bindBody(form)
  } catch {
    // PocketBase answers the unreadable body itself
  }

  return typeof form[name] === 'string' ? form[name] : ''
}

/** Router middleware for auth-with-otp (`otp_guard.pb.js` checks the route): runs before PocketBase's handler. */
function guardAuthWithOTP(e) {
  const otpId = bindField(e, 'otpId')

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
 * Router middleware for request-otp. PocketBase also binds XML, but the guard can't read an XML body a second time, so
 * all unknown emails sent that way shared one dummy list. The prefixes match PocketBase's own binder.
 */
function guardRequestOTP(e) {
  const contentType = e.request.header.get('Content-Type')
  const allowed = ['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data']

  if (!allowed.some((prefix) => contentType.startsWith(prefix))) {
    throw new BadRequestError('Send the request as JSON or form data.')
  }

  return e.next()
}

/**
 * request-otp for an email without an account. PocketBase answers a random id it forgets; this answers the same kind
 * of id but remembers the email, so tries on it count exactly like tries on a real account's code. Like PocketBase for
 * a real account, it repeats the newest id once the email has 10 live ids.
 */
function answerUnknownEmail(e) {
  if (e.record) {
    return e.next()
  }

  // Fold A-Z only, like the NOCASE email index: `toLowerCase()` also turns U+212A (Kelvin sign) into `k`
  const email = bindField(e, 'email').replace(/[A-Z]/g, (char) => char.toLowerCase())
  const now = nowSeconds()
  let otpId = ''
  let isNew = false

  $app.store().setFunc(PREFIX + 'dummies:' + email, (old) => {
    const live = parseTimes(old).filter((dummy) => now - dummy.at < DUMMY_LIFETIME_SECONDS)

    if (live.length >= LIVE_CODE_LIMIT) {
      otpId = live[live.length - 1].id
    } else {
      otpId = $security.randomStringWithAlphabet(ID_LENGTH, ID_ALPHABET)
      isNew = true
      live.push({ id: otpId, at: now })
    }

    return JSON.stringify(live)
  })

  // Outside `setFunc`: the store lock isn't reentrant
  if (isNew) {
    $app.store().set(PREFIX + 'dummy:' + otpId, now + '|' + email)
  }

  return e.json(200, { otpId })
}

/**
 * PocketBase verifies an unverified account on its first code sign-in and then replaces its password, which is the
 * license key. Keys must keep working until they are retired, so verify the account here, without the new password.
 * Accounts are only created by provisioning (the users create rule is closed), so nobody can pre-register someone
 * else's email, which is what the password reset protects against.
 */
function keepLicenseKey(e) {
  // Once anyone can create accounts (e.g. OAuth sign-up), PocketBase's password reset is needed again
  if (e.collection.createRule !== null) {
    return e.next()
  }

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

    if (key.startsWith(PREFIX + 'dummies:')) {
      if (!parseTimes(value).some((dummy) => now - dummy.at < DUMMY_LIFETIME_SECONDS)) {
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
  guardRequestOTP,
  answerUnknownEmail,
  keepLicenseKey,
  cleanup
}

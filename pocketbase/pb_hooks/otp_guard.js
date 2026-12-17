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
 *
 * A try counts while it is on its way to PocketBase, then for the window from PocketBase's answer. PocketBase's own
 * window opens when its handler counts the try, so this guard always counts it at least as long.
 */
const ACCOUNT_IP_LIMIT = 5
const ACCOUNT_IP_WINDOW_SECONDS = 180

/** Tries per account (or per unknown email) from all IPs together: caps guessing from many IPs. */
const ACCOUNT_LIMIT = 10
const ACCOUNT_WINDOW_SECONDS = 3600

/**
 * Codes asked for per IP, whatever the email, so one client can't fill the store and have new codes refused to everyone.
 */
const REQUEST_IP_LIMIT = 30
const REQUEST_IP_WINDOW_SECONDS = 600

/** Matches PocketBase's dummy OTP id (`core.GenerateDefaultRandomId`). */
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const ID_LENGTH = 15
/** PocketBase reuses an account's newest code once it has this many live ones. */
const LIVE_CODE_LIMIT = 10
/**
 * Store entries at which request-otp is refused, to everyone alike, so a flood of made-up addresses can't grow memory
 * without end. A request adds up to three entries: its IP's counter and, for an unknown email, the id and its list.
 */
const MAX_STORE_ENTRIES = 100000

const PREFIX = 'otpguard:'

/** The time of a try that has no answer yet: it stays in every window until `countFromNow` dates it. */
const PENDING = Number.MAX_SAFE_INTEGER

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
 * Runs `run` in a database transaction. PocketBase has one write connection, so transactions run one at a time: a lock
 * that can't be left behind. Every change to a counter or a dummy list, and every removal, goes through here: the
 * store can't delete a key and check its value in one step, so an unlocked removal could drop a fresh entry.
 */
function oneAtATime(app, run) {
  app.runInTransaction((txApp) => run(txApp))
}

/**
 * Sliding window: allows the call when fewer than `limit` tries happened in the last `windowSeconds`, and records it
 * with the time `at` (default: now). `setFunc` holds the store lock, so parallel requests can't all slip through.
 */
function consume(key, limit, windowSeconds, at) {
  let allowed = false

  oneAtATime($app, () =>
    $app.store().setFunc(PREFIX + key, (old) => {
      const now = nowSeconds()
      const recent = parseTimes(old).filter((time) => now - time < windowSeconds)

      if (recent.length < limit) {
        recent.push(at || now)
        allowed = true
      }

      return JSON.stringify(recent)
    })
  )

  return allowed
}

/** Dates one pending try under `key` now: they are all alike, so any one of them will do. */
function countFromNow(key) {
  oneAtATime($app, () =>
    $app.store().setFunc(PREFIX + key, (old) => {
      const times = parseTimes(old).sort((a, b) => a - b)
      times.pop()
      times.push(nowSeconds())

      return JSON.stringify(times)
    })
  )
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

    if (Date.now() <= Number(dummy.slice(0, separator))) {
      return 'email:' + dummy.slice(separator + 1)
    }
  }

  return null
}

/** Refuses a body the guard can't read the way PocketBase will. */
function refuseBody() {
  throw new BadRequestError('Send the request as JSON or form data.')
}

/**
 * JSON and form bodies only: PocketBase also binds XML, which the guard can't read a second time. The prefixes match
 * PocketBase's own binder.
 */
function requireJsonOrForm(e) {
  const contentType = e.request.header.get('Content-Type')
  const allowed = ['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data']

  if (!allowed.some((prefix) => contentType.startsWith(prefix))) {
    refuseBody()
  }
}

/**
 * Reads one body field with PocketBase's own binder, so JSON keys in any letter case and form bodies bind exactly as
 * they do for PocketBase's handler. `requestInfo().body` matches keys exactly, which let `OTPID` skip the guard.
 *
 * A body that fails to bind is refused. PocketBase would read it again and can then get further than the guard did (the
 * next JSON document, or the readable part of a broken form), and check a code that was never counted.
 */
function bindField(e, name) {
  const form = new DynamicModel({ [name]: '' })

  try {
    e.bindBody(form)
  } catch {
    refuseBody()
  }

  return typeof form[name] === 'string' ? form[name] : ''
}

/** Router middleware for auth-with-otp (`otp_guard.pb.js` checks the route): runs before PocketBase's handler. */
function guardAuthWithOTP(e) {
  requireJsonOrForm(e)

  const otpId = bindField(e, 'otpId')

  if (!otpId || otpId.length > 255) {
    return e.next()
  }

  const subject = subjectOf(e.app, otpId)

  if (!subject) {
    return e.next()
  }

  const ipKey = 'ip:' + subject + ':' + e.realIP()

  if (
    !consume('code:' + otpId, CODE_LIMIT, CODE_WINDOW_SECONDS) ||
    !consume(ipKey, ACCOUNT_IP_LIMIT, ACCOUNT_IP_WINDOW_SECONDS, PENDING)
  ) {
    throw new TooManyRequestsError(TOO_MANY_MESSAGE)
  }

  // From here on, every way out dates the pending try
  try {
    if (!consume(subject, ACCOUNT_LIMIT, ACCOUNT_WINDOW_SECONDS)) {
      // A third party can cause this, locking the member out of code sign-in: leave support something to go on. It
      // lifts within an hour, or at once when PocketBase restarts
      if (subject.startsWith('account:')) {
        e.app.logger().warn('Code sign-in refused: the account reached its hourly limit', 'subject', subject)
      }

      throw new TooManyRequestsError(TOO_MANY_MESSAGE)
    }

    return e.next()
  } finally {
    countFromNow(ipKey)
  }
}

/** Logs that the per-IP limit is off, once until the cleanup job drops the mark. */
function warnNoProxyHeader(app) {
  if ($app.store().has(PREFIX + 'no-proxy-header')) {
    return
  }

  $app.store().set(PREFIX + 'no-proxy-header', '')
  app.logger().warn('Code requests are not limited per IP: no trusted proxy header gave the visitor address')
}

/** Router middleware for request-otp. Unknown emails sent as XML would all share one dummy list. */
function guardRequestOTP(e) {
  requireJsonOrForm(e)

  // Only when a trusted proxy header gave the visitor's address: without one (PocketBase's "User IP proxy headers" not
  // set), every request comes from the proxy's address and this limit would be everyone's together.
  if (e.realIP() === e.remoteIP()) {
    warnNoProxyHeader(e.app)
  } else if (
    // Nothing is counted while the store is full: `answerUnknownEmail` refuses everyone then
    $app.store().length() < MAX_STORE_ENTRIES &&
    !consume('request-ip:' + e.realIP(), REQUEST_IP_LIMIT, REQUEST_IP_WINDOW_SECONDS)
  ) {
    throw new TooManyRequestsError(TOO_MANY_MESSAGE)
  }

  return e.next()
}

/**
 * request-otp for an email without an account. PocketBase answers a random id it forgets; this answers the same kind
 * of id but remembers the email, so tries on it count exactly like tries on a real account's code. Like PocketBase for
 * a real account, it repeats the newest id once the email has 10 live ids.
 */
function answerUnknownEmail(e) {
  // Full: unknown emails' ids could not be remembered, so their tries could not be limited like real ones. Refuse real
  // and unknown emails alike until the cleanup job has made room.
  if ($app.store().length() >= MAX_STORE_ENTRIES) {
    throw new TooManyRequestsError(TOO_MANY_MESSAGE)
  }

  // PocketBase counts an account's live codes and saves the new one without a lock, so parallel requests got more than
  // 10 ids, which unknown emails never do. In a transaction, count and save happen one request at a time. PocketBase is
  // made for this: it answers after the commit and sends the email with the app it had before.
  if (e.record) {
    return oneAtATime(e.app, (txApp) => {
      const app = e.app
      e.app = txApp

      try {
        e.next()
      } finally {
        e.app = app
      }
    })
  }

  // PocketBase has already refused emails over 255 characters, so the store never holds longer ones.
  // Fold A-Z only, like the NOCASE email index: `toLowerCase()` also turns U+212A (Kelvin sign) into `k`
  const email = bindField(e, 'email').replace(/[A-Z]/g, (char) => char.toLowerCase())
  let otpId = ''

  oneAtATime(e.app, () => {
    // Read here: ids can expire while the request waits for its turn, and real ones are judged after the same wait
    const now = Date.now()
    // Like PocketBase, a code is live until more than the collection's OTP duration has passed, in milliseconds
    const expiresAt = now + e.collection.otp.duration * 1000
    let isNew = false

    $app.store().setFunc(PREFIX + 'dummies:' + email, (old) => {
      const live = parseTimes(old).filter((dummy) => now <= dummy.until)

      if (live.length >= LIVE_CODE_LIMIT) {
        otpId = live[live.length - 1].id
      } else {
        otpId = $security.randomStringWithAlphabet(ID_LENGTH, ID_ALPHABET)
        isNew = true
        live.push({ id: otpId, until: expiresAt })
      }

      return JSON.stringify(live)
    })

    // Outside `setFunc`: the store lock isn't reentrant
    if (isNew) {
      $app.store().set(PREFIX + 'dummy:' + otpId, expiresAt + '|' + email)
    }
  })

  return e.json(200, { otpId })
}

/**
 * A right code, after PocketBase checked it. PocketBase deletes it only now, so parallel requests all got a session for
 * one code: only the first may go on.
 */
function acceptCode(e) {
  if (!consume('used:' + e.otp.id, 1, CODE_WINDOW_SECONDS)) {
    throw new BadRequestError('Invalid or expired OTP')
  }

  return keepLicenseKey(e)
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

/** Whether a store entry is no longer needed. */
function isExpired(key, value) {
  if (key.startsWith(PREFIX + 'dummy:')) {
    return !(Date.now() <= Number(String(value).split('|')[0]))
  }

  if (key.startsWith(PREFIX + 'dummies:')) {
    return !parseTimes(value).some((dummy) => Date.now() <= dummy.until)
  }

  const times = parseTimes(value)
  const windowSeconds = key.startsWith(PREFIX + 'request-ip:') ? REQUEST_IP_WINDOW_SECONDS : CODE_WINDOW_SECONDS

  return !times.length || nowSeconds() - Math.max(...times) >= windowSeconds
}

/** Drops expired counters and dummy ids, so memory stays small. */
function cleanup() {
  const store = $app.store()

  // The JSVM docs don't list `keys()`, but the Go store has it (the cleanup test runs it)
  for (const key of store.keys()) {
    if (typeof key !== 'string' || !key.startsWith(PREFIX) || !isExpired(key, store.get(key))) {
      continue
    }

    // Read again: a request may have replaced the entry since
    oneAtATime($app, () => {
      if (isExpired(key, store.get(key))) {
        store.remove(key)
      }
    })
  }
}

module.exports = {
  CODE_LIMIT,
  ACCOUNT_IP_LIMIT,
  ACCOUNT_LIMIT,
  guardAuthWithOTP,
  guardRequestOTP,
  answerUnknownEmail,
  acceptCode,
  cleanup
}

/**
 * `pocketbase/pb_hooks` against a real, throwaway PocketBase. Skipped unless `POCKETBASE_BIN` points to a PocketBase
 * binary of the production version (v0.40.6):
 *
 *   POCKETBASE_BIN=/path/to/pocketbase pnpm vitest run test/pocketbase/pb-hooks.test.ts
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const pocketBaseBin = process.env.POCKETBASE_BIN
const hooksSource = process.env.PB_HOOKS_SOURCE ?? resolve(__dirname, '../../pocketbase/pb_hooks')
const superuser = { email: 'admin@example.test', password: 'throwaway-admin-password' }

/**
 * Test-only hook: no SMTP, so keep each OTP email's code in memory and expose it. Like a successful send, it records
 * the address on the OTP (\`sentTo\`), which is what makes PocketBase verify the account on its first code sign-in.
 */
const mailSinkHook = `
onMailerRecordOTPSend((e) => {
  // A test turned SMTP on to make sending fail: let the real send run. Throwing here instead would depend on whether
  // this file or the production hook registered first, and PocketBase loads hook files in random order.
  if ($app.settings().smtp.enabled) return e.next()

  // Mail goes out in the background and, without SMTP's delay, can run before the OTP's transaction commits
  let otp
  for (let i = 0; !otp && i < 1000; i++) {
    try {
      otp = e.app.findOTPById(e.meta.otpId)
    } catch {
      sleep(5)
    }
  }

  otp.setSentTo(e.message.to[0].address)
  e.app.save(otp)
  $app.store().set('test:otp:' + e.meta.otpId, e.meta.password)
})

// Makes saving a code slow, like a busy database
onRecordCreateExecute((e) => {
  sleep($app.store().get('test:saveDelayMs') || 0)
  e.next()
}, '_otps')

routerAdd('POST', '/test/save-delay/{ms}', (e) => {
  $app.store().set('test:saveDelayMs', Number(e.request.pathValue('ms')))

  return e.json(200, {})
})

routerAdd('POST', '/test/fill-store/{count}', (e) => {
  for (let i = 0; i < Number(e.request.pathValue('count')); i++) $app.store().set('test:filler:' + i, '')

  return e.json(200, {})
})

routerAdd('DELETE', '/test/fill-store', (e) => {
  for (const key of $app.store().keys()) {
    if (key.startsWith('test:filler:')) $app.store().remove(key)
  }

  return e.json(200, {})
})

// Makes a guard counter's tries \`seconds\` older
routerAdd('POST', '/test/age', (e) => {
  const { key, seconds } = e.requestInfo().body
  const times = JSON.parse($app.store().get('otpguard:' + key))
  $app.store().set('otpguard:' + key, JSON.stringify(times.map((time) => time - seconds)))

  return e.json(200, {})
})

// Stalls the next code try between the guard (priority 0) and PocketBase's handler
routerUse(
  new Middleware((e) => {
    const ms = $app.store().get('test:handlerDelayMs')

    if (ms && e.request.url.path.endsWith('/auth-with-otp')) {
      $app.store().set('test:handlerDelayMs', 0)
      sleep(ms)
    }

    return e.next()
  }, 1)
)

routerAdd('POST', '/test/handler-delay/{ms}', (e) => {
  $app.store().set('test:handlerDelayMs', Number(e.request.pathValue('ms')))

  return e.json(200, {})
})

routerAdd('GET', '/test/otp/{id}', (e) => {
  return e.json(200, { password: $app.store().get('test:otp:' + e.request.pathValue('id')) || '' })
})

routerAdd('GET', '/test/guard-counters', (e) => {
  const keys = $app.store().keys().filter((key) => key.startsWith('otpguard:'))
  const ips = keys.filter((key) => key.startsWith('otpguard:request-ip:')).length

  // Per-IP counters apart: every request-otp from a new IP adds one, whatever else it does
  return e.json(200, { count: keys.length - ips, ips })
})

// An entry last counted \`age\` seconds ago
routerAdd('POST', '/test/seed/{key}/{age}', (e) => {
  const time = Math.floor(Date.now() / 1000) - Number(e.request.pathValue('age'))
  $app.store().set('otpguard:' + e.request.pathValue('key'), JSON.stringify([time]))

  return e.json(200, {})
})
`

let pb: PocketBase
let ipCounter = 1

/** A new client IP per call unless one is given. PocketBase trusts `CF-Connecting-IP` here, like production. */
function nextIp() {
  ipCounter += 1

  return `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`
}

type ApiInit = { method?: string; body?: unknown; form?: Record<string, string>; token?: string; ip?: string }

async function api(path: string, init: ApiInit = {}, base = pb.url) {
  const response = await fetch(base + path, {
    method: init.method ?? (init.body || init.form ? 'POST' : 'GET'),
    headers: {
      'Content-Type': init.form ? 'application/x-www-form-urlencoded' : 'application/json',
      'CF-Connecting-IP': init.ip ?? nextIp(),
      ...(init.token ? { Authorization: init.token } : {})
    },
    body: init.form ? new URLSearchParams(init.form).toString() : init.body ? JSON.stringify(init.body) : undefined
  })
  const text = await response.text()

  return { status: response.status, body: text ? JSON.parse(text) : null }
}

const admin = (path: string, init: { method?: string; body?: unknown } = {}, instance = pb) =>
  api(path, { ...init, token: instance.token }, instance.url)

async function createUser(email: string, verified: boolean, instance = pb) {
  const password = `KEY-${Math.random().toString(36).slice(2)}-${Date.now()}`
  const { status, body } = await admin(
    '/api/collections/users/records',
    { body: { email, password, passwordConfirm: password, verified } },
    instance
  )

  expect(status).toBe(200)

  return { id: body.id as string, email, password }
}

async function requestOtp(email: string, ip?: string) {
  const { status, body } = await api('/api/collections/users/request-otp', { body: { email }, ip })

  expect(status).toBe(200)

  return body.otpId as string
}

async function sentCode(otpId: string) {
  for (let i = 0; i < 50; i++) {
    const { body } = await api(`/test/otp/${otpId}`)

    if (body.password) return body.password as string

    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  throw new Error('no OTP email captured')
}

const authWithOtp = (otpId: string, password: string, ip?: string, query = '', base = pb.url) =>
  api(`/api/collections/users/auth-with-otp${query}`, { body: { otpId, password }, ip }, base)

const signInWithKey = (identity: string, password: string, base = pb.url) =>
  api('/api/collections/users/auth-with-password', { body: { identity, password } }, base)

/** Opens a realtime connection and resolves with PocketBase's first event (`PB_CONNECT`), or the error status. */
async function connectRealtime(base = pb.url) {
  const controller = new AbortController()
  const response = await fetch(`${base}/api/realtime`, { signal: controller.signal })

  try {
    if (!response.ok || !response.body) return `status ${response.status}`

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''

    while (!text.includes('\n\n')) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }

    return /^event:(\S+)/m.exec(text)?.[1] ?? text
  } finally {
    controller.abort()
  }
}

async function loginEvents(userId: string) {
  const { body } = await admin(`/api/collections/login_events/records?filter=${encodeURIComponent(`user="${userId}"`)}`)

  return (body.items as { method: string }[]).map((item) => item.method).sort()
}

/** Five tries with wrong codes, then a sixth: the status codes PocketBase answers. */
async function wrongTries(otpId: string, count: number, ip?: string) {
  const statuses: number[] = []

  for (let i = 0; i < count; i++) {
    statuses.push((await authWithOtp(otpId, '000000', ip)).status)
  }

  return statuses
}

type PocketBase = { url: string; token: string; stop: () => Promise<void> }

/** Starts a throwaway, production-like PocketBase with the hooks from `source` (minus `skip`) plus the test mail sink. */
async function startPocketBase(source: string, skip: string[] = []): Promise<PocketBase> {
  const dir = mkdtempSync(join(tmpdir(), 'r34-pb-hooks-'))
  const hooksDir = join(dir, 'pb_hooks')
  const dataDir = join(dir, 'pb_data')
  const port = 18000 + Math.floor(Math.random() * 1000)
  const url = `http://127.0.0.1:${port}`

  cpSync(source, hooksDir, { recursive: true, filter: (path) => !skip.some((name) => path.endsWith(`/${name}`)) })
  writeFileSync(join(hooksDir, 'zz_test_mail_sink.pb.js'), mailSinkHook)

  execFileSync(pocketBaseBin!, ['superuser', 'upsert', superuser.email, superuser.password, `--dir=${dataDir}`])

  // Fail fast with PocketBase's own output when it doesn't start (a hook syntax error, a port in use)
  let output = ''
  let exited = false
  const server: ChildProcess = spawn(
    pocketBaseBin!,
    ['serve', `--http=127.0.0.1:${port}`, `--dir=${dataDir}`, `--hooksDir=${hooksDir}`],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  server.stdout?.on('data', (chunk) => (output += chunk))
  server.stderr?.on('data', (chunk) => (output += chunk))
  server.on('exit', () => (exited = true))

  const stop = async () => {
    // Not `exitCode`: it stays `null` when a signal killed the process
    if (!exited) {
      const done = new Promise((resolve) => server.once('exit', resolve))
      server.kill()
      await done
    }

    rmSync(dir, { recursive: true, force: true })
  }

  let healthy = false
  for (let i = 0; i < 100 && !healthy && !exited; i++) {
    try {
      healthy = (await fetch(`${url}/api/health`)).ok
    } catch {
      // Not up yet
    }

    if (!healthy) await new Promise((resolve) => setTimeout(resolve, 100))
  }

  if (!healthy || exited) {
    await stop()
    throw new Error(`PocketBase did not start:\n${output}`)
  }

  // Stop it again if the setup below fails, so no PocketBase outlives the suite
  try {
    const auth = await api(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
      url
    )
    const instance = { url, token: auth.body.token as string, stop }

    // Production-like setup: OTP on (10 min, 6 digits), key sign-in, closed sign-up, a NOCASE email index and
    // `CF-Connecting-IP` trusted
    const { body: collection } = await admin('/api/collections/users', {}, instance)
    const users = await admin(
      '/api/collections/users',
      {
        method: 'PATCH',
        body: {
          createRule: null,
          otp: { enabled: true, duration: 600, length: 6 },
          passwordAuth: { enabled: true, identityFields: ['email'] },
          indexes: (collection.indexes as string[]).map((index) =>
            index.replace('(`email`)', '(`email` COLLATE NOCASE)')
          )
        }
      },
      instance
    )
    expect(users.status).toBe(200)
    expect(users.body.indexes.join()).toContain('(`email` COLLATE NOCASE)')
    expect(
      (
        await admin(
          '/api/settings',
          { method: 'PATCH', body: { trustedProxy: { headers: ['CF-Connecting-IP'] } } },
          instance
        )
      ).status
    ).toBe(200)
    expect(
      (
        await admin(
          '/api/collections',
          {
            body: {
              name: 'login_events',
              type: 'base',
              fields: [
                { name: 'user', type: 'relation', collectionId: '_pb_users_auth_', required: true, maxSelect: 1 },
                { name: 'method', type: 'select', values: ['otp', 'link', 'key', 'password', 'google'], maxSelect: 1 },
                { name: 'created', type: 'autodate', onCreate: true }
              ],
              indexes: ['CREATE UNIQUE INDEX `idx_login_events_user_method` ON `login_events` (`user`, `method`)']
            }
          },
          instance
        )
      ).status
    ).toBe(200)

    return instance
  } catch (error) {
    await stop()
    throw error
  }
}

describe.skipIf(!pocketBaseBin)('PocketBase hooks (throwaway PocketBase)', () => {
  // `PB_HOOKS_SOURCE` runs the suite against other hooks, e.g. none, to see each test fail without them
  beforeAll(async () => {
    pb = await startPocketBase(hooksSource)
  }, 60000)

  afterAll(() => pb?.stop())

  it('kills a code after 5 tries, from any number of IPs', async () => {
    const user = await createUser('dead-code@example.test', true)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)

    // Every try from a new IP: PocketBase's own limit (per account and IP) never triggers
    expect(await wrongTries(otpId, 5)).toEqual([400, 400, 400, 400, 400])
    expect((await authWithOtp(otpId, code)).status).toBe(429)
  })

  it('answers unknown emails exactly like real accounts, so the limits reveal nobody', async () => {
    const user = await createUser('real@example.test', true)
    const ip = nextIp()
    const otherIp = nextIp()

    const realId = await requestOtp(user.email, ip)
    const unknownId = await requestOtp('nobody@example.test', otherIp)

    expect(unknownId).toMatch(/^[a-z0-9]{15}$/)
    // Same IP, one code: 5 wrong codes, then 429
    expect(await wrongTries(realId, 6, ip)).toEqual([400, 400, 400, 400, 400, 429])
    expect(await wrongTries(unknownId, 6, otherIp)).toEqual([400, 400, 400, 400, 400, 429])

    // Same IP, two codes, 3 + 3 tries: PocketBase's per-account limit used to answer 429 only for real accounts
    const user2 = await createUser('real2@example.test', true)
    const ip2 = nextIp()
    const ip3 = nextIp()
    const real = [await requestOtp(user2.email, ip2), await requestOtp(user2.email, ip2)]
    const unknown = [await requestOtp('nobody2@example.test', ip3), await requestOtp('nobody2@example.test', ip3)]

    const realStatuses = [...(await wrongTries(real[0]!, 3, ip2)), ...(await wrongTries(real[1]!, 3, ip2))]
    const unknownStatuses = [...(await wrongTries(unknown[0]!, 3, ip3)), ...(await wrongTries(unknown[1]!, 3, ip3))]

    expect(realStatuses).toEqual([400, 400, 400, 400, 400, 429])
    expect(unknownStatuses).toEqual(realStatuses)
  })

  it("outlasts PocketBase's own limit however long a try takes to reach it", async () => {
    const user = await createUser('window-edge@example.test', true)
    const accounts = [
      [user.email, `account:${user.id}`],
      ['nobody-window-edge@example.test', 'email:nobody-window-edge@example.test']
    ] as const
    const statuses: number[] = []

    for (const [email, subject] of accounts) {
      const ip = nextIp()
      const otpId = await requestOtp(email)
      // The first try stalls after the guard has counted it, so PocketBase's 180 s window opens that much later
      expect((await api('/test/handler-delay/16000', { method: 'POST' })).status).toBe(200)
      expect(await wrongTries(otpId, 5, ip)).toEqual([400, 400, 400, 400, 400])
      // 175 s later, so PocketBase's window is still open
      expect((await api('/test/age', { body: { key: `ip:${subject}:${ip}`, seconds: 175 } })).status).toBe(200)
      statuses.push((await authWithOtp(await requestOtp(email), '000000', ip)).status)
    }

    expect(statuses).toEqual([429, 429])
  }, 60000)

  it('refuses a code try it cannot read the way PocketBase will, so none goes uncounted', async () => {
    const user = await createUser('unreadable-body@example.test', true)
    const send = async (type: string, body: (otpId: string, code: string) => string) => {
      const otpId = await requestOtp(user.email)
      const response = await fetch(`${pb.url}/api/collections/users/auth-with-otp`, {
        method: 'POST',
        headers: { 'Content-Type': type, 'CF-Connecting-IP': nextIp() },
        body: body(otpId, await sentCode(otpId))
      })

      return [response.status, ((await response.json()) as { message: string }).message]
    }
    const refused = [400, expect.stringMatching(/^Send the request as JSON or form data/)]

    // A first document the guard can't bind, long enough that PocketBase reads on to the next one
    expect(
      await send(
        'application/json',
        (otpId, code) => '{"otpId":1}'.padEnd(64) + JSON.stringify({ otpId, password: code })
      )
    ).toEqual(refused)
    // PocketBase keeps what it could parse of a broken form
    expect(
      await send('application/x-www-form-urlencoded', (otpId, code) => `otpId=${otpId}&password=${code}&broken=%zz`)
    ).toEqual(refused)
    expect(
      await send('application/xml', (otpId, code) => `<f><OTPId>${otpId}</OTPId><Password>${code}</Password></f>`)
    ).toEqual(refused)
  })

  it('counts a try for as long as it is on its way to PocketBase', async () => {
    const user = await createUser('in-flight@example.test', true)
    const accounts = [
      [user.email, `account:${user.id}`],
      ['nobody-in-flight@example.test', 'email:nobody-in-flight@example.test']
    ] as const

    for (const [email, subject] of accounts) {
      const ip = nextIp()
      const otpId = await requestOtp(email)
      expect((await api('/test/handler-delay/5000', { method: 'POST' })).status).toBe(200)
      const stalled = authWithOtp(otpId, '000000', ip)
      await new Promise((resolve) => setTimeout(resolve, 500))
      // As if it had been on its way for over 180 s already
      expect((await api('/test/age', { body: { key: `ip:${subject}:${ip}`, seconds: 181 } })).status).toBe(200)

      expect(await wrongTries(otpId, 4, ip)).toEqual([400, 400, 400, 400])
      expect(await wrongTries(await requestOtp(email), 1, ip)).toEqual([429])
      expect((await stalled).status).toBe(400)
    }
  }, 60000)

  it('caps tries per account across all IPs and codes', async () => {
    const user = await createUser('many-ips@example.test', true)
    const statuses: number[] = []

    // 3 codes x 4 tries, every try from a new IP
    for (let i = 0; i < 3; i++) {
      const otpId = await requestOtp(user.email)
      statuses.push(...(await wrongTries(otpId, 4)))
    }

    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(400))
    expect(statuses.slice(10)).toEqual([429, 429])

    // The right code is refused too while the account is capped
    const otpId = await requestOtp(user.email)
    expect((await authWithOtp(otpId, await sentCode(otpId))).status).toBe(429)
  })

  it('lets only 5 of 20 parallel tries on one code through', async () => {
    const user = await createUser('parallel@example.test', true)
    const otpId = await requestOtp(user.email)

    const statuses = await Promise.all(
      Array.from({ length: 20 }, () => authWithOtp(otpId, '000000').then((r) => r.status))
    )

    expect(statuses.filter((status) => status === 400)).toHaveLength(5)
    expect(statuses.filter((status) => status === 429)).toHaveLength(15)
  })

  it('creates no counters for made-up, used or expired code ids', async () => {
    const before = (await api('/test/guard-counters')).body.count as number

    for (let i = 0; i < 30; i++) {
      expect((await authWithOtp(`madeup${i}`.padEnd(15, 'x'), '000000')).status).toBe(400)
    }

    expect((await api('/test/guard-counters')).body.count).toBe(before)
  })

  it('signs in with the right code', async () => {
    const user = await createUser('ok@example.test', true)
    const otpId = await requestOtp(user.email)

    expect(await wrongTries(otpId, 2)).toEqual([400, 400])
    const { status, body } = await authWithOtp(otpId, await sentCode(otpId))

    expect(status).toBe(200)
    expect(body.record.id).toBe(user.id)
  })

  it('lets one of several parallel requests with the right code sign in', async () => {
    const user = await createUser('one-use@example.test', true)

    for (let round = 0; round < 3; round++) {
      const otpId = await requestOtp(user.email, nextIp())
      const code = await sentCode(otpId)
      // 3 rounds of 3: within the account's 10 tries per hour
      const statuses = await Promise.all(
        Array.from({ length: 3 }, () => authWithOtp(otpId, code).then((r) => r.status))
      )

      expect(statuses.sort()).toEqual([200, 400, 400])
    }
  })

  it('keeps the license key of an unverified account after its first code sign-in', async () => {
    const user = await createUser('unverified@example.test', false)
    const otpId = await requestOtp(user.email)
    const isVerified = async () => (await admin(`/api/collections/users/records/${user.id}`)).body.verified as boolean

    // A wrong code never reaches the hook that verifies the account
    const code = await sentCode(otpId)
    expect(await wrongTries(otpId, 1)).toEqual([400])
    expect(await isVerified()).toBe(false)

    expect((await authWithOtp(otpId, code)).status).toBe(200)
    expect(await isVerified()).toBe(true)
    expect((await signInWithKey(user.email, user.password)).status).toBe(200)
  })

  it('records each sign-in method once, server-side, and clients cannot write login_events', async () => {
    const user = await createUser('events@example.test', true)

    const keyAuth = await signInWithKey(user.email, user.password)
    expect(keyAuth.status).toBe(200)
    await signInWithKey(user.email, user.password)

    const typedId = await requestOtp(user.email)
    expect((await authWithOtp(typedId, await sentCode(typedId), undefined, '?via=otp')).status).toBe(200)

    const linkId = await requestOtp(user.email)
    expect((await authWithOtp(linkId, await sentCode(linkId), undefined, '?via=link')).status).toBe(200)

    // A refresh is not a sign-in
    expect(
      (await api('/api/collections/users/auth-refresh', { method: 'POST', token: keyAuth.body.token })).status
    ).toBe(200)

    expect(await loginEvents(user.id)).toEqual(['key', 'link', 'otp'])

    // The create rule stays closed
    const clientWrite = await api('/api/collections/login_events/records', {
      body: { user: user.id, method: 'google' },
      token: keyAuth.body.token
    })
    expect(clientWrite.status).toBe(403)
    expect(await loginEvents(user.id)).toEqual(['key', 'link', 'otp'])
  })

  it('binds the code id like PocketBase: JSON keys in any letter case, form bodies', async () => {
    const user = await createUser('key-case@example.test', true)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)
    const path = '/api/collections/users/auth-with-otp'

    const statuses = [
      (await api(path, { body: { OTPID: otpId, password: '000000' } })).status,
      (await api(path, { body: { OtpId: otpId, password: '000000' } })).status,
      (await api(path, { body: { otpid: otpId, password: '000000' } })).status,
      (await api(path, { form: { otpId, password: '000000' } })).status,
      // Form keys are case-sensitive for PocketBase too: it sees no code id here (400), and nor does the guard
      (await api(path, { form: { OTPID: otpId, password: '000000' } })).status
    ]

    // PocketBase checked the first four (400, wrong code), and the guard counted them
    expect(statuses).toEqual([400, 400, 400, 400, 400])
    expect((await authWithOtp(otpId, '000000')).status).toBe(400)
    expect((await authWithOtp(otpId, code)).status).toBe(429)
  })

  it('binds the email like PocketBase, so unknown emails sent any way are limited', async () => {
    const path = '/api/collections/users/request-otp'
    const ids = [
      (await api(path, { body: { EMAIL: 'Nobody-Case@Example.test' } })).body.otpId as string,
      (await api(path, { form: { email: 'nobody-case@example.test' } })).body.otpId as string
    ]

    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]{15}$/)
      expect(await wrongTries(id, 6)).toEqual([400, 400, 400, 400, 400, 429])
    }
  })

  it('keeps a Kelvin-sign lookalike apart on request-otp, for real and unknown emails alike', async () => {
    const user = await createUser('kelvin-ids@example.test', true)

    for (const email of [user.email, 'kelvin-nobody@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 10; i++) ids.push(await requestOtp(email))

      // U+212A lowercases to `k`, but the NOCASE index doesn't match it: it is another, unknown email
      expect(ids).not.toContain(await requestOtp(email.replace('k', '\u212A')))
    }
  })

  it('does not count wrong tries on a Kelvin-sign lookalike against the real or unknown email', async () => {
    const user = await createUser('kelvin-tries@example.test', true)

    for (const email of [user.email, 'kelvin-nobody-tries@example.test']) {
      // 10 tries, the hourly cap, spread over two codes of the lookalike
      for (let i = 0; i < 2; i++) await wrongTries(await requestOtp(email.replace('k', '\u212A')), 5)

      expect(await wrongTries(await requestOtp(email), 1)).toEqual([400])
    }
  })

  it('refuses an XML request-otp, for real and unknown emails alike', async () => {
    const user = await createUser('xml@example.test', true)

    for (const email of [user.email, 'nobody-xml@example.test']) {
      const response = await fetch(`${pb.url}/api/collections/users/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/xml', 'CF-Connecting-IP': nextIp() },
        body: `<request><Email>${email}</Email></request>`
      })

      expect(response.status).toBe(400)
      expect(await response.json()).not.toHaveProperty('otpId')
    }
  })

  it('repeats the newest code id after 10 live ones, for real and unknown emails alike', async () => {
    const user = await createUser('ten-codes@example.test', true)

    for (const email of [user.email, 'nobody-ten@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 12; i++) ids.push(await requestOtp(email))

      expect(new Set(ids.slice(0, 10)).size).toBe(10)
      expect(ids.slice(10)).toEqual([ids[9], ids[9]])
    }
  })

  it('hands out no extra code ids to parallel requests, for real and unknown emails alike', async () => {
    const user = await createUser('parallel-ids@example.test', true)

    for (const email of [user.email, 'nobody-parallel-ids@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 9; i++) ids.push(await requestOtp(email))

      ids.push(...(await Promise.all(Array.from({ length: 8 }, () => requestOtp(email)))))

      expect(new Set(ids).size).toBe(10)
    }
  })

  it('hands out no extra code ids while saving a code is slow', async () => {
    const user = await createUser('slow-save@example.test', true)

    for (const email of [user.email, 'nobody-slow-save@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 9; i++) ids.push(await requestOtp(email))

      expect((await api('/test/save-delay/3500', { method: 'POST' })).status).toBe(200)

      try {
        ids.push(...(await Promise.all([requestOtp(email), requestOtp(email)])))
      } finally {
        await api('/test/save-delay/0', { method: 'POST' })
      }

      expect(new Set(ids).size).toBe(10)
    }
  }, 30000)

  it('answers like unknown emails when the code email cannot be sent', async () => {
    const user = await createUser('send-fails@example.test', true)

    // Nothing listens on port 1, so every email fails to send
    const smtp = (enabled: boolean) =>
      admin('/api/settings', { method: 'PATCH', body: { smtp: { enabled, host: '127.0.0.1', port: 1 } } })
    expect((await smtp(true)).status).toBe(200)

    try {
      for (const email of [user.email, 'nobody-send-fails@example.test']) {
        const ids: string[] = []

        for (let i = 0; i < 12; i++) {
          ids.push(await requestOtp(email))
          // The email is sent in the background: give its failure time to be handled
          await new Promise((resolve) => setTimeout(resolve, 100))
        }

        // Ten ids, then the newest again, and each one dies after 5 tries
        expect(new Set(ids).size).toBe(10)
        expect(await wrongTries(ids[0]!, 6)).toEqual([400, 400, 400, 400, 400, 429])
      }
    } finally {
      await smtp(false)
    }
  }, 30000)

  it('limits code tries on every path PocketBase serves the code routes under', async () => {
    const variants = [
      '/api/collections/users/auth-with-otp/',
      '//api/collections/users/auth-with-otp',
      '/api//collections/users/auth-with-otp',
      '/API/collections/users/auth-with-otp',
      '/api/collections/users/Auth-With-OTP',
      '/api/collections/users/%61uth-with-otp',
      '/api/%63ollections/users/auth-with-otp',
      '/api/collections/%75sers/auth-with-otp',
      '/api/collections/_pb_users_auth_/auth-with-otp',
      '/api/collections/users%2F/auth-with-otp'
    ]
    const served: string[] = []

    for (const [index, path] of variants.entries()) {
      const otpId = await requestOtp(`nobody-path-${index}@example.test`)
      const statuses: number[] = []

      // A new IP every time, so only the guard can answer 429
      for (let i = 0; i < 6; i++) {
        const response = await fetch(pb.url + path, {
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': nextIp() },
          body: JSON.stringify({ otpId, password: '000000' })
        })
        statuses.push(response.status)
      }

      // PocketBase checked the code (400): then the guard must have counted the try
      if (statuses.includes(400)) {
        served.push(path)
        expect({ path, statuses }).toEqual({ path, statuses: [400, 400, 400, 400, 400, 429] })
      } else {
        expect(statuses.every((status) => status === 404 || (status >= 300 && status < 400))).toBe(true)
      }
    }

    // Percent-encoded letters and the collection id are served
    expect(served).toContain('/api/collections/users/%61uth-with-otp')
    expect(served).toContain('/api/collections/_pb_users_auth_/auth-with-otp')
  })

  it('refuses an email over 255 characters before the hooks remember anything', async () => {
    const before = (await api('/test/guard-counters')).body.count as number
    const email = `${'a'.repeat(244)}@example.test`
    const { status, body } = await api('/api/collections/users/request-otp', { body: { email } })

    expect(email.length).toBeGreaterThan(255)
    expect(status).toBe(400)
    expect(body.otpId).toBeUndefined()
    expect((await api('/test/guard-counters')).body.count).toBe(before)
  })

  it('refuses new codes to real and unknown emails alike while the store is full', async () => {
    const user = await createUser('full-store@example.test', true)
    const earlierId = await requestOtp(user.email)

    expect((await api('/test/fill-store/100000', { method: 'POST' })).status).toBe(200)

    try {
      const before = (await api('/test/guard-counters')).body

      for (const email of [user.email, 'nobody-full-store@example.test']) {
        const { status, body } = await api('/api/collections/users/request-otp', { body: { email } })

        expect(status).toBe(429)
        expect(body.otpId).toBeUndefined()
      }

      expect((await api('/test/guard-counters')).body).toEqual(before)
      // Codes already sent still sign in
      expect((await authWithOtp(earlierId, await sentCode(earlierId))).status).toBe(200)
    } finally {
      await api('/test/fill-store', { method: 'DELETE' })
    }

    expect(await requestOtp('nobody-full-store@example.test')).toMatch(/^[a-z0-9]{15}$/)
  }, 30000)

  it('limits code requests per IP, for real and unknown emails alike', async () => {
    const user = await createUser('request-ip@example.test', true)
    const ip = nextIp()

    // So one client can't fill the store, which would refuse new codes to everyone
    for (let i = 0; i < 30; i++) await requestOtp(`nobody-request-ip-${i}@example.test`, ip)

    for (const email of [user.email, 'nobody-request-ip@example.test']) {
      const { status, body } = await api('/api/collections/users/request-otp', { body: { email }, ip })

      expect(status).toBe(429)
      expect(body.otpId).toBeUndefined()
    }

    expect(await requestOtp(user.email)).toMatch(/^[a-z0-9]{15}$/)
  }, 30000)

  it('does not limit per IP when PocketBase cannot tell visitors apart', async () => {
    // No proxy header: every request seems to come from the proxy, so one counter would be everyone's
    for (let i = 0; i < 31; i++) {
      const response = await fetch(`${pb.url}/api/collections/users/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `nobody-no-proxy-header-${i}@example.test` })
      })

      expect(response.status).toBe(200)
    }

    // It says so, so a missing PocketBase setting gets noticed
    const filter = encodeURIComponent('message~"not limited per IP"')

    await expect
      .poll(async () => (await admin(`/api/logs?filter=${filter}`)).body.items.length, {
        timeout: 10000,
        interval: 500
      })
      .toBeGreaterThan(0)
  }, 30000)

  it('logs a member who reaches the hourly account limit', async () => {
    const user = await createUser('account-log@example.test', true)

    for (let i = 0; i < 3; i++) await wrongTries(await requestOtp(user.email), 4)

    const filter = encodeURIComponent(`data.subject="account:${user.id}"`)
    const logged = async () => (await admin(`/api/logs?filter=${filter}`)).body.items as { message: string }[]

    // PocketBase writes its logs in batches, a few seconds later
    await expect
      .poll(async () => (await logged())[0]?.message, { timeout: 10000, interval: 500 })
      .toBe('Code sign-in refused: the account reached its hourly limit')
  }, 30000)

  it('drops expired entries in the cleanup job and keeps live ones', async () => {
    const setDuration = async (duration: number) => {
      const otp = { enabled: true, duration, length: 6 }

      expect((await admin('/api/collections/users', { method: 'PATCH', body: { otp } })).status).toBe(200)
    }
    const counters = async () => (await api('/test/guard-counters')).body.count as number
    const runCleanup = async () => {
      expect((await admin('/api/crons/otpGuardCleanup', { method: 'POST' })).status).toBe(204)
      // The job runs in the background
      await new Promise((resolve) => setTimeout(resolve, 500))
    }

    const liveId = await requestOtp('nobody-live@example.test')
    expect(await wrongTries(liveId, 5)).toEqual([400, 400, 400, 400, 400])
    await runCleanup()
    const before = await counters()

    await setDuration(10)

    try {
      // A list and one id
      await requestOtp('nobody-cleanup@example.test')
      expect(await counters()).toBe(before + 2)

      // Per-IP counters expire after their own, shorter window: the old one goes, the same-aged code counter stays
      const ips = async () => (await api('/test/guard-counters')).body.ips as number
      const ipsBefore = await ips()
      expect((await api('/test/seed/request-ip:old/601', { method: 'POST' })).status).toBe(200)
      expect((await api('/test/seed/code:ten-minutes-old/601', { method: 'POST' })).status).toBe(200)

      await new Promise((resolve) => setTimeout(resolve, 10_500))
      await runCleanup()

      expect(await counters()).toBe(before + 1)
      expect(await ips()).toBe(ipsBefore)
      expect((await authWithOtp(liveId, '000000')).status).toBe(429)
    } finally {
      await setDuration(600)
    }
  }, 30000)

  it('judges which ids are live when its turn comes, not when the request arrives', async () => {
    const lifetime = 10_000
    const setDuration = async (duration: number) => {
      const otp = { enabled: true, duration, length: 6 }

      expect((await admin('/api/collections/users', { method: 'PATCH', body: { otp } })).status).toBe(200)
    }
    const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time))
    const user = await createUser('queued@example.test', true)
    const other = await createUser('queued-slow@example.test', true)

    await setDuration(lifetime / 1000)

    try {
      for (const email of [user.email, 'nobody-queued@example.test']) {
        const ids: string[] = []

        for (let i = 0; i < 10; i++) ids.push(await requestOtp(email))

        // Just before they expire, another request holds the database for long enough that they do
        await sleep(lifetime - 1500)
        expect((await api('/test/save-delay/3000', { method: 'POST' })).status).toBe(200)
        const slow = requestOtp(other.email)
        await sleep(300)

        try {
          expect(ids).not.toContain(await requestOtp(email))
          await slow
        } finally {
          await api('/test/save-delay/0', { method: 'POST' })
        }
      }
    } finally {
      await setDuration(600)
    }
  }, 60000)

  it("expires unknown emails' code ids to the millisecond, like real ones", async () => {
    const lifetime = 10_000
    const setDuration = async (duration: number) => {
      const otp = { enabled: true, duration, length: 6 }

      expect((await admin('/api/collections/users', { method: 'PATCH', body: { otp } })).status).toBe(200)
    }
    const sleepUntil = (time: number) => new Promise((resolve) => setTimeout(resolve, time - Date.now()))
    const user = await createUser('expiry@example.test', true)
    const emails = [user.email, 'nobody-expiry@example.test']

    await setDuration(lifetime / 1000)

    try {
      // Issue in the middle of a second, where rounding the issue time down to whole seconds would show
      const start = Math.ceil(Date.now() / 1000) * 1000 + 500
      await sleepUntil(start)

      const ids: string[][] = [[], []]

      for (const [index, email] of emails.entries()) {
        for (let i = 0; i < 10; i++) ids[index]!.push(await requestOtp(email))

        expect(await wrongTries(ids[index]![0]!, 5)).toEqual([400, 400, 400, 400, 400])
      }

      const lastIssued = Date.now()

      // Just before the first codes expire: both are still dead from 5 tries, and both repeat the 10th id
      await sleepUntil(start + lifetime - 300)

      for (const [index, email] of emails.entries()) {
        expect((await authWithOtp(ids[index]![0]!, '000000')).status).toBe(429)
        expect(await requestOtp(email)).toBe(ids[index]![9])
      }

      // Just after all of them expired: both are unknown ids, and both get a new one
      await sleepUntil(lastIssued + lifetime + 700)

      for (const [index, email] of emails.entries()) {
        expect((await authWithOtp(ids[index]![0]!, '000000')).status).toBe(400)
        expect(ids[index]).not.toContain(await requestOtp(email))
      }
    } finally {
      await setDuration(600)
    }
  }, 30000)

  it('leaves other routes alone: key sign-in, superuser API and realtime', async () => {
    const user = await createUser('other-routes@example.test', true)

    expect((await signInWithKey(user.email, user.password)).status).toBe(200)
    expect((await admin('/api/collections/users/records?perPage=1')).status).toBe(200)
    expect(await connectRealtime()).toBe('PB_CONNECT')
  })
})

describe.skipIf(!pocketBaseBin)('PocketBase hooks without otp_guard.js (throwaway PocketBase)', () => {
  let broken: PocketBase

  beforeAll(async () => {
    broken = await startPocketBase(hooksSource, ['otp_guard.js'])
  }, 60000)

  afterAll(() => broken?.stop())

  it('fails closed on the code routes only', async () => {
    const user = await createUser('no-guard@example.test', true, broken)

    // Key sign-in, superuser calls (n8n) and realtime keep working
    expect((await signInWithKey(user.email, user.password, broken.url)).status).toBe(200)
    expect((await admin('/api/collections/users/records?perPage=1', {}, broken)).status).toBe(200)
    expect(await connectRealtime(broken.url)).toBe('PB_CONNECT')

    // Code sign-in refuses (PocketBase answers hook errors with 400), even with the right code
    const request = await api('/api/collections/users/request-otp', { body: { email: user.email } }, broken.url)
    expect(request.status).toBe(400)
    expect(request.body.otpId).toBeUndefined()

    const otp = await admin(
      '/api/collections/_otps/records',
      { body: { collectionRef: '_pb_users_auth_', recordRef: user.id, password: '123456' } },
      broken
    )
    expect(otp.status).toBe(200)
    expect((await authWithOtp(otp.body.id, '123456', undefined, '', broken.url)).status).toBe(400)
  })
})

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
const port = 18000 + Math.floor(Math.random() * 1000)
const baseUrl = `http://127.0.0.1:${port}`
const superuser = { email: 'admin@example.test', password: 'throwaway-admin-password' }

/**
 * Test-only hook: no SMTP, so keep each OTP email's code in memory and expose it. Like a successful send, it records
 * the address on the OTP (\`sentTo\`), which is what makes PocketBase verify the account on its first code sign-in.
 */
const mailSinkHook = `
onMailerRecordOTPSend((e) => {
  $app.store().set('test:otp:' + e.meta.otpId, e.meta.password)

  const otp = e.app.findOTPById(e.meta.otpId)
  otp.setSentTo(e.message.to[0].address)
  e.app.save(otp)
})

routerAdd('GET', '/test/otp/{id}', (e) => {
  return e.json(200, { password: $app.store().get('test:otp:' + e.request.pathValue('id')) || '' })
})

routerAdd('GET', '/test/guard-counters', (e) => {
  return e.json(200, { count: $app.store().keys().filter((key) => key.startsWith('otpguard:')).length })
})
`

let server: ChildProcess | undefined
let dir = ''
let superuserToken = ''
let ipCounter = 1

/** A new client IP per call unless one is given. PocketBase trusts `CF-Connecting-IP` here, like production. */
function nextIp() {
  ipCounter += 1

  return `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`
}

async function api(path: string, init: { method?: string; body?: unknown; token?: string; ip?: string } = {}) {
  const response = await fetch(baseUrl + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': init.ip ?? nextIp(),
      ...(init.token ? { Authorization: init.token } : {})
    },
    body: init.body ? JSON.stringify(init.body) : undefined
  })
  const text = await response.text()

  return { status: response.status, body: text ? JSON.parse(text) : null }
}

const admin = (path: string, init: { method?: string; body?: unknown } = {}) =>
  api(path, { ...init, token: superuserToken })

async function createUser(email: string, verified: boolean) {
  const password = `KEY-${Math.random().toString(36).slice(2)}-${Date.now()}`
  const { status, body } = await admin('/api/collections/users/records', {
    body: { email, password, passwordConfirm: password, verified }
  })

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

const authWithOtp = (otpId: string, password: string, ip?: string, query = '') =>
  api(`/api/collections/users/auth-with-otp${query}`, { body: { otpId, password }, ip })

const signInWithKey = (identity: string, password: string) =>
  api('/api/collections/users/auth-with-password', { body: { identity, password } })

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

describe.skipIf(!pocketBaseBin)('PocketBase hooks (throwaway PocketBase)', () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'r34-pb-hooks-'))
    const hooksDir = join(dir, 'pb_hooks')
    const dataDir = join(dir, 'pb_data')

    // `PB_HOOKS_SOURCE` runs the suite against other hooks, e.g. none, to see each test fail without them
    cpSync(process.env.PB_HOOKS_SOURCE ?? resolve(__dirname, '../../pocketbase/pb_hooks'), hooksDir, {
      recursive: true
    })
    writeFileSync(join(hooksDir, 'zz_test_mail_sink.pb.js'), mailSinkHook)

    execFileSync(pocketBaseBin!, ['superuser', 'upsert', superuser.email, superuser.password, `--dir=${dataDir}`])

    // Fail fast with PocketBase's own output when it doesn't start (a hook syntax error, a port in use)
    let output = ''
    let exited = false
    server = spawn(
      pocketBaseBin!,
      ['serve', `--http=127.0.0.1:${port}`, `--dir=${dataDir}`, `--hooksDir=${hooksDir}`],
      {
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
    server.stdout?.on('data', (chunk) => (output += chunk))
    server.stderr?.on('data', (chunk) => (output += chunk))
    server.on('exit', () => (exited = true))

    let healthy = false
    for (let i = 0; i < 100 && !healthy && !exited; i++) {
      try {
        healthy = (await fetch(`${baseUrl}/api/health`)).ok
      } catch {
        // Not up yet
      }

      if (!healthy) await new Promise((resolve) => setTimeout(resolve, 100))
    }

    if (!healthy || exited) {
      throw new Error(`PocketBase did not start:\n${output}`)
    }

    const auth = await api('/api/collections/_superusers/auth-with-password', {
      body: { identity: superuser.email, password: superuser.password }
    })
    superuserToken = auth.body.token

    // Production-like setup: OTP on (10 min, 6 digits), key sign-in, `CF-Connecting-IP` trusted
    expect(
      (
        await admin('/api/collections/users', {
          method: 'PATCH',
          body: {
            otp: { enabled: true, duration: 600, length: 6 },
            passwordAuth: { enabled: true, identityFields: ['email'] }
          }
        })
      ).status
    ).toBe(200)
    expect(
      (await admin('/api/settings', { method: 'PATCH', body: { trustedProxy: { headers: ['CF-Connecting-IP'] } } }))
        .status
    ).toBe(200)
    expect(
      (
        await admin('/api/collections', {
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
        })
      ).status
    ).toBe(200)
  }, 60000)

  afterAll(async () => {
    if (server && server.exitCode === null) {
      const exited = new Promise((resolve) => server!.once('exit', resolve))
      server.kill()
      await exited
    }

    if (dir) rmSync(dir, { recursive: true, force: true })
  })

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

  it('keeps the license key of an unverified account after its first code sign-in', async () => {
    const user = await createUser('unverified@example.test', false)
    const otpId = await requestOtp(user.email)

    expect((await authWithOtp(otpId, await sentCode(otpId))).status).toBe(200)

    const { body } = await admin(`/api/collections/users/records/${user.id}`)
    expect(body.verified).toBe(true)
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
})

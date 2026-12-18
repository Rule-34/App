/**
 * `pocketbase/pb_hooks` against a real, throwaway PocketBase. Skipped unless `POCKETBASE_BIN` points to a PocketBase
 * binary of the production version (v0.40.6), kept outside the OS temp dir (PocketBase turns on `--dev` there):
 *
 *   POCKETBASE_BIN=/path/to/pocketbase pnpm vitest run test/pocketbase/pb-hooks.test.ts
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const pocketBaseBin = process.env.POCKETBASE_BIN
const superuser = { email: 'admin@example.test', password: 'throwaway-admin-password' }

/** Test-only hook: no SMTP, so keep each OTP email's code in memory, and make saving a code slow on demand. */
const testHook = `
onMailerRecordOTPSend((e) => {
  // Mail goes out in the background and can run before the OTP's transaction commits
  let otp
  for (let i = 0; !otp && i < 1000; i++) {
    try {
      otp = e.app.findOTPById(e.meta.otpId)
    } catch {
      sleep(5)
    }
  }

  // Like a successful send: this is what makes PocketBase verify the account on its first code sign-in
  otp.setSentTo(e.message.to[0].address)
  e.app.save(otp)
  $app.store().set('test:otp:' + e.meta.otpId, e.meta.password)
})

onRecordCreateExecute((e) => {
  sleep($app.store().get('test:saveDelayMs') || 0)
  e.next()
}, '_otps')

routerAdd('POST', '/test/save-delay/{ms}', (e) => {
  $app.store().set('test:saveDelayMs', Number(e.request.pathValue('ms')))

  return e.json(200, {})
})

routerAdd('GET', '/test/otp/{id}', (e) => {
  return e.json(200, { password: $app.store().get('test:otp:' + e.request.pathValue('id')) || '' })
})
`

let pb: { url: string; token: string; stop: () => Promise<void> }
let ipCounter = 1

/** A new client IP per call unless one is given. PocketBase trusts `CF-Connecting-IP` here, like production. */
function nextIp() {
  ipCounter += 1

  return `198.51.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`
}

type ApiInit = { method?: string; body?: unknown; type?: string; raw?: string; token?: string; ip?: string }

async function api(path: string, init: ApiInit = {}, base = pb.url) {
  const response = await fetch(base + path, {
    method: init.method ?? (init.body || init.raw ? 'POST' : 'GET'),
    headers: {
      'Content-Type': init.type ?? 'application/json',
      'CF-Connecting-IP': init.ip ?? nextIp(),
      ...(init.token ? { Authorization: init.token } : {})
    },
    body: init.raw ?? (init.body ? JSON.stringify(init.body) : undefined)
  })
  const text = await response.text()

  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function createUser(email: string, verified: boolean) {
  const password = `KEY-${Math.random().toString(36).slice(2)}-${Date.now()}`
  const { status, body } = await api('/api/collections/users/records', {
    body: { email, password, passwordConfirm: password, verified },
    token: pb.token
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

const authWithOtp = (otpId: string, password: string, ip?: string) =>
  api('/api/collections/users/auth-with-otp', { body: { otpId, password }, ip })

/** The status codes PocketBase answers to `count` tries with a wrong code. */
async function wrongTries(otpId: string, count: number, ip?: string) {
  const statuses: number[] = []

  for (let i = 0; i < count; i++) {
    statuses.push((await authWithOtp(otpId, '000000', ip)).status)
  }

  return statuses
}

/** Starts a throwaway, production-like PocketBase with the hooks plus the test hook. */
async function startPocketBase() {
  const dir = mkdtempSync(join(tmpdir(), 'r34-pb-hooks-'))
  const hooksDir = join(dir, 'pb_hooks')
  const dataDir = join(dir, 'pb_data')
  const port = 18000 + Math.floor(Math.random() * 1000)
  const url = `http://127.0.0.1:${port}`

  cpSync(resolve(__dirname, '../../pocketbase/pb_hooks'), hooksDir, { recursive: true })
  writeFileSync(join(hooksDir, 'zz_test.pb.js'), testHook)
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
    if (!exited) {
      const done = new Promise((resolve) => server.once('exit', resolve))
      server.kill()
      await done
    }

    rmSync(dir, { recursive: true, force: true })
  }

  try {
    for (let i = 0; i < 100 && !exited; i++) {
      if (
        await fetch(`${url}/api/health`).then(
          (r) => r.ok,
          () => false
        )
      )
        break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    if (exited) throw new Error(`PocketBase did not start:\n${output}`)

    const auth = await api(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
      url
    )
    const token = auth.body.token as string
    const { body: collection } = await api('/api/collections/users', { token }, url)

    // Production-like setup: OTP on (10 min, 6 digits), key sign-in, closed sign-up, a NOCASE email index and
    // `CF-Connecting-IP` trusted
    const users = await api(
      '/api/collections/users',
      {
        method: 'PATCH',
        token,
        body: {
          createRule: null,
          otp: { enabled: true, duration: 600, length: 6 },
          passwordAuth: { enabled: true, identityFields: ['email'] },
          indexes: (collection.indexes as string[]).map((index) =>
            index.replace('(`email`)', '(`email` COLLATE NOCASE)')
          )
        }
      },
      url
    )
    const settings = await api(
      '/api/settings',
      { method: 'PATCH', token, body: { trustedProxy: { headers: ['CF-Connecting-IP'] } } },
      url
    )

    expect([users.status, settings.status]).toEqual([200, 200])

    return { url, token, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

describe.skipIf(!pocketBaseBin)('PocketBase hooks (throwaway PocketBase)', () => {
  beforeAll(async () => {
    pb = await startPocketBase()
  }, 60000)

  afterAll(() => pb?.stop())

  it('kills a code after 5 tries, from any number of IPs and in parallel', async () => {
    const user = await createUser('dead-code@example.test', true)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)

    // Every try from a new IP: PocketBase's own limit (per account and IP) never triggers
    expect(await wrongTries(otpId, 5)).toEqual([400, 400, 400, 400, 400])
    expect((await authWithOtp(otpId, code)).status).toBe(429)

    // 20 parallel tries on another code: exactly 5 get through
    const parallel = await requestOtp(user.email)
    const statuses = await Promise.all(Array.from({ length: 20 }, () => authWithOtp(parallel, '000000')))

    expect(statuses.filter(({ status }) => status === 400)).toHaveLength(5)
    expect(statuses.filter(({ status }) => status === 429)).toHaveLength(15)
  })

  it('caps tries per account across all IPs and codes, the right code included', async () => {
    const user = await createUser('many-ips@example.test', true)
    const statuses: number[] = []

    // 3 codes x 4 tries, every try from a new IP
    for (let i = 0; i < 3; i++) statuses.push(...(await wrongTries(await requestOtp(user.email), 4)))

    expect(statuses).toEqual([...Array(10).fill(400), 429, 429])

    const otpId = await requestOtp(user.email)
    expect((await authWithOtp(otpId, await sentCode(otpId))).status).toBe(429)
  })

  it('answers unknown emails exactly like real accounts, so the limits reveal nobody', async () => {
    const user = await createUser('real@example.test', true)

    for (const email of [user.email, 'nobody@example.test']) {
      const ip = nextIp()
      const ids: string[] = []

      for (let i = 0; i < 12; i++) ids.push(await requestOtp(email, ip))

      // 10 live codes, then the newest again
      expect(ids[0]).toMatch(/^[a-z0-9]{15}$/)
      expect(new Set(ids.slice(0, 10)).size).toBe(10)
      expect(ids.slice(10)).toEqual([ids[9], ids[9]])

      // Same IP, two codes, 3 + 3 tries: PocketBase's per-account limit used to answer 429 only for real accounts
      const statuses = [...(await wrongTries(ids[0]!, 3, ip)), ...(await wrongTries(ids[1]!, 3, ip))]
      expect(statuses).toEqual([400, 400, 400, 400, 400, 429])

      // One code, 5 wrong tries, then 429
      expect(await wrongTries(ids[2]!, 6)).toEqual([400, 400, 400, 400, 400, 429])
    }
  })

  it('folds emails like the NOCASE index: any case is one email, a Kelvin sign is another', async () => {
    const user = await createUser('kelvin@example.test', true)

    for (const email of [user.email, 'kelvin-nobody@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 10; i++) ids.push(await requestOtp(email))

      expect(await requestOtp(email.toUpperCase())).toBe(ids[9])

      // U+212A lowercases to `k`, but the index doesn't match it: it shares no ids and no tries with the real email
      const lookalike = email.replace('k', 'K')
      expect(ids).not.toContain(await requestOtp(lookalike))

      for (let i = 0; i < 2; i++) await wrongTries(await requestOtp(lookalike), 5)

      expect(await wrongTries(ids[9]!, 1)).toEqual([400])
    }
  })

  it('refuses bodies the guard cannot read the way PocketBase will, so no try goes uncounted', async () => {
    const user = await createUser('unreadable-body@example.test', true)
    const send = async (type: string, body: (otpId: string, code: string) => string) => {
      const otpId = await requestOtp(user.email)
      const { status, body: answer } = await api('/api/collections/users/auth-with-otp', {
        type,
        raw: body(otpId, await sentCode(otpId))
      })

      return [status, answer.message]
    }
    const refused = [400, expect.stringMatching(/^Send the request as JSON or form data/)]

    // A first JSON document the guard can't bind, long enough that PocketBase reads on to the next one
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

    // The same for a code request, for real and unknown emails alike
    for (const email of [user.email, 'nobody-xml@example.test']) {
      const { status, body } = await api('/api/collections/users/request-otp', {
        type: 'application/xml',
        raw: `<request><Email>${email}</Email></request>`
      })

      expect([status, body.otpId]).toEqual([400, undefined])
    }
  })

  it('hands out no extra code ids to parallel requests, even while saving a code is slow', async () => {
    const user = await createUser('parallel-ids@example.test', true)

    for (const email of [user.email, 'nobody-parallel-ids@example.test']) {
      const ids: string[] = []

      for (let i = 0; i < 8; i++) ids.push(await requestOtp(email))

      expect((await api('/test/save-delay/3500', { method: 'POST' })).status).toBe(200)

      try {
        ids.push(...(await Promise.all([requestOtp(email), requestOtp(email), requestOtp(email)])))
      } finally {
        await api('/test/save-delay/0', { method: 'POST' })
      }

      // 10 ids at most, as many as PocketBase keeps alive
      expect(new Set(ids).size).toBe(10)
    }
  }, 30000)

  it('lets one of several parallel requests with the right code sign in', async () => {
    const user = await createUser('one-use@example.test', true)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)

    const results = await Promise.all(Array.from({ length: 3 }, () => authWithOtp(otpId, code)))

    expect(results.map(({ status }) => status).sort()).toEqual([200, 400, 400])
  })

  it('keeps the license key of an unverified account after its first code sign-in', async () => {
    const user = await createUser('unverified@example.test', false)
    const otpId = await requestOtp(user.email)
    const isVerified = async () =>
      (await api(`/api/collections/users/records/${user.id}`, { token: pb.token })).body.verified as boolean

    expect((await authWithOtp(otpId, await sentCode(otpId))).status).toBe(200)
    expect(await isVerified()).toBe(true)

    const key = await api('/api/collections/users/auth-with-password', {
      body: { identity: user.email, password: user.password }
    })
    expect(key.status).toBe(200)
  })

  it('limits code requests per IP, for real and unknown emails alike', async () => {
    const user = await createUser('request-ip@example.test', true)
    const ip = nextIp()

    // So one client can't fill the store, which would refuse new codes to everyone
    for (let i = 0; i < 30; i++) await requestOtp(`nobody-request-ip-${i}@example.test`, ip)

    for (const email of [user.email, 'nobody-request-ip@example.test']) {
      const { status, body } = await api('/api/collections/users/request-otp', { body: { email }, ip })

      expect([status, body.otpId]).toEqual([429, undefined])
    }

    expect(await requestOtp(user.email)).toMatch(/^[a-z0-9]{15}$/)
  }, 30000)
})

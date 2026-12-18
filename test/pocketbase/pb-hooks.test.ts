/**
 * `pocketbase/pb_hooks` against a real PocketBase v0.40.6 binary outside the OS temp dir (where PB enables `--dev`):
 *
 *   POCKETBASE_BIN=/path/to/pocketbase TMPDIR=$HOME/r34-pbtest-tmp pnpm vitest run test/pocketbase/pb-hooks.test.ts
 */
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const pocketBaseBin = process.env.POCKETBASE_BIN
const hooksSource = resolve(__dirname, '../../pocketbase/pb_hooks')
const superuser = { email: 'admin@example.test', password: 'throwaway-admin-password' }

const testHook = `
onMailerRecordOTPSend((e) => {
  if ($app.settings().smtp.enabled) return e.next()
  let otp
  for (let i = 0; !otp && i < 1000; i++) {
    try { otp = e.app.findOTPById(e.meta.otpId) } catch { sleep(5) }
  }
  otp.setSentTo(e.message.to[0].address)
  e.app.save(otp)
  $app.store().set('test:otp:' + e.meta.otpId, e.meta.password)
})
onRecordCreateExecute((e) => { sleep($app.store().get('test:saveDelayMs') || 0); e.next() }, '_otps')
routerUse(new Middleware((e) => {
  const ms = $app.store().get('test:handlerDelayMs')
  if (ms && e.request.url.path.endsWith('/auth-with-otp')) { $app.store().set('test:handlerDelayMs', 0); sleep(ms) }
  return e.next()
}, 1))
routerAdd('POST', '/test/save-delay/{ms}', (e) => { $app.store().set('test:saveDelayMs', Number(e.request.pathValue('ms'))); return e.json(200, {}) })
routerAdd('POST', '/test/handler-delay/{ms}', (e) => { $app.store().set('test:handlerDelayMs', Number(e.request.pathValue('ms'))); return e.json(200, {}) })
routerAdd('POST', '/test/fill-store/{count}', (e) => {
  for (let i = 0; i < Number(e.request.pathValue('count')); i++) $app.store().set('test:filler:' + i, '')
  return e.json(200, {})
})
routerAdd('DELETE', '/test/fill-store', (e) => {
  for (const key of $app.store().keys()) { if (key.startsWith('test:filler:')) $app.store().remove(key) }
  return e.json(200, {})
})
routerAdd('POST', '/test/age', (e) => {
  const { key, seconds } = e.requestInfo().body
  const times = JSON.parse($app.store().get('otpguard:' + key))
  $app.store().set('otpguard:' + key, JSON.stringify(times.map((t) => t - seconds)))
  return e.json(200, {})
})
routerAdd('POST', '/test/seed/{key}/{age}', (e) => {
  $app.store().set('otpguard:' + e.request.pathValue('key'), JSON.stringify([Math.floor(Date.now() / 1000) - Number(e.request.pathValue('age'))]))
  return e.json(200, {})
})
routerAdd('GET', '/test/otp/{id}', (e) => e.json(200, { password: $app.store().get('test:otp:' + e.request.pathValue('id')) || '' }))
routerAdd('GET', '/test/guard-counters', (e) => {
  const keys = $app.store().keys().filter((k) => k.startsWith('otpguard:'))
  const ips = keys.filter((k) => k.startsWith('otpguard:request-ip:')).length
  return e.json(200, { count: keys.length - ips, ips })
})
`

type PocketBase = { url: string; token: string; stop: () => Promise<void> }
type ApiInit = {
  method?: string
  body?: unknown
  form?: Record<string, string>
  type?: string
  raw?: string
  token?: string
  ip?: string | null
}

let pb: PocketBase
let ipCounter = 1
const nextIp = () => `198.51.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function api(path: string, init: ApiInit = {}, base = pb.url) {
  const headers: Record<string, string> = {
    'Content-Type': init.type ?? (init.form ? 'application/x-www-form-urlencoded' : 'application/json'),
    ...(init.ip !== null ? { 'CF-Connecting-IP': init.ip ?? nextIp() } : {}),
    ...(init.token ? { Authorization: init.token } : {})
  }
  const response = await fetch(base + path, {
    method: init.method ?? (init.body || init.form || init.raw ? 'POST' : 'GET'),
    redirect: 'manual',
    headers,
    body:
      init.raw ??
      (init.form ? new URLSearchParams(init.form).toString() : init.body ? JSON.stringify(init.body) : undefined)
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
    await wait(50)
  }
  throw new Error('no OTP email captured')
}

const authWithOtp = (otpId: string, password: string, ip?: string, query = '', base = pb.url) =>
  api(`/api/collections/users/auth-with-otp${query}`, { body: { otpId, password }, ip }, base)

const signInWithKey = (identity: string, password: string, base = pb.url) =>
  api('/api/collections/users/auth-with-password', { body: { identity, password } }, base)

async function wrongTries(otpId: string, count: number, ip?: string) {
  const statuses: number[] = []
  for (let i = 0; i < count; i++) statuses.push((await authWithOtp(otpId, '000000', ip)).status)

  return statuses
}

async function setOtpDuration(duration: number) {
  const res = await admin('/api/collections/users', {
    method: 'PATCH',
    body: { otp: { enabled: true, duration, length: 6 } }
  })
  expect(res.status).toBe(200)
}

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

async function startPocketBase(skip: string[] = []): Promise<PocketBase> {
  const dir = mkdtempSync(join(tmpdir(), 'r34-pb-hooks-'))
  const hooksDir = join(dir, 'pb_hooks')
  const dataDir = join(dir, 'pb_data')
  const port = 18000 + Math.floor(Math.random() * 1000)
  const url = `http://127.0.0.1:${port}`

  cpSync(hooksSource, hooksDir, { recursive: true, filter: (p) => !skip.some((name) => p.endsWith(`/${name}`)) })
  writeFileSync(join(hooksDir, 'zz_test.pb.js'), testHook)
  execFileSync(pocketBaseBin!, ['superuser', 'upsert', superuser.email, superuser.password, `--dir=${dataDir}`])

  let output = ''
  let exited = false
  const server = spawn(
    pocketBaseBin!,
    ['serve', `--http=127.0.0.1:${port}`, `--dir=${dataDir}`, `--hooksDir=${hooksDir}`],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  server.stdout?.on('data', (chunk) => (output += chunk))
  server.stderr?.on('data', (chunk) => (output += chunk))
  server.on('exit', () => (exited = true))

  const stop = async () => {
    if (!exited) {
      const done = new Promise((r) => server.once('exit', r))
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
      await wait(100)
    }
    if (exited) throw new Error(`PocketBase did not start:\n${output}`)

    const { body: auth } = await api(
      '/api/collections/_superusers/auth-with-password',
      { body: { identity: superuser.email, password: superuser.password } },
      url
    )
    const instance = { url, token: auth.token as string, stop }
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
    const settings = await admin(
      '/api/settings',
      { method: 'PATCH', body: { trustedProxy: { headers: ['CF-Connecting-IP'] } } },
      instance
    )
    const events = await admin(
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
    expect([users.status, settings.status, events.status]).toEqual([200, 200, 200])

    return instance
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

    expect(await wrongTries(otpId, 5)).toEqual([400, 400, 400, 400, 400])
    expect((await authWithOtp(otpId, code)).status).toBe(429)

    const parallel = await requestOtp(user.email)
    const statuses = await Promise.all(Array.from({ length: 20 }, () => authWithOtp(parallel, '000000')))
    expect(statuses.filter(({ status }) => status === 400)).toHaveLength(5)
    expect(statuses.filter(({ status }) => status === 429)).toHaveLength(15)
  })

  it('caps tries per account across all IPs and codes, the right code included', async () => {
    const user = await createUser('many-ips@example.test', true)
    const statuses: number[] = []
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

      expect(ids[0]).toMatch(/^[a-z0-9]{15}$/)
      expect(new Set(ids.slice(0, 10)).size).toBe(10)
      expect(ids.slice(10)).toEqual([ids[9], ids[9]])

      const statuses = [...(await wrongTries(ids[0]!, 3, ip)), ...(await wrongTries(ids[1]!, 3, ip))]
      expect(statuses).toEqual([400, 400, 400, 400, 400, 429])
      expect(await wrongTries(ids[2]!, 6)).toEqual([400, 400, 400, 400, 400, 429])
    }
  })

  it('folds emails like the NOCASE index: any case is one email, a Kelvin sign is another', async () => {
    const user = await createUser('kelvin@example.test', true)

    for (const email of [user.email, 'kelvin-nobody@example.test']) {
      const ids: string[] = []
      for (let i = 0; i < 10; i++) ids.push(await requestOtp(email))

      expect(await requestOtp(email.toUpperCase())).toBe(ids[9])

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

    expect(
      await send(
        'application/json',
        (otpId, code) => '{"otpId":1}'.padEnd(64) + JSON.stringify({ otpId, password: code })
      )
    ).toEqual(refused)
    expect(
      await send('application/x-www-form-urlencoded', (otpId, code) => `otpId=${otpId}&password=${code}&broken=%zz`)
    ).toEqual(refused)
    expect(
      await send('application/xml', (otpId, code) => `<f><OTPId>${otpId}</OTPId><Password>${code}</Password></f>`)
    ).toEqual(refused)

    for (const email of [user.email, 'nobody-xml@example.test']) {
      const { status, body } = await api('/api/collections/users/request-otp', {
        type: 'application/xml',
        raw: `<request><Email>${email}</Email></request>`
      })
      expect([status, body.otpId]).toEqual([400, undefined])
    }
  })

  it('binds JSON keys in any case and form fields like PocketBase on both code routes', async () => {
    const user = await createUser('key-case@example.test', true)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)
    const authPath = '/api/collections/users/auth-with-otp'

    const authStatuses = [
      (await api(authPath, { body: { OTPID: otpId, password: '000000' } })).status,
      (await api(authPath, { body: { OtpId: otpId, password: '000000' } })).status,
      (await api(authPath, { body: { otpid: otpId, password: '000000' } })).status,
      (await api(authPath, { form: { otpId, password: '000000' } })).status,
      // Form keys are case-sensitive in PocketBase too: not counted as a try
      (await api(authPath, { form: { OTPID: otpId, password: '000000' } })).status
    ]
    expect(authStatuses).toEqual([400, 400, 400, 400, 400])
    expect((await authWithOtp(otpId, '000000')).status).toBe(400)
    expect((await authWithOtp(otpId, code)).status).toBe(429)

    const reqPath = '/api/collections/users/request-otp'
    const ids = [
      (await api(reqPath, { body: { EMAIL: 'Nobody-Case@Example.test' } })).body.otpId as string,
      (await api(reqPath, { form: { email: 'nobody-case@example.test' } })).body.otpId as string
    ]
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]{15}$/)
      expect(await wrongTries(id, 6)).toEqual([400, 400, 400, 400, 400, 429])
    }
  })

  it('serializes parallel code requests and parallel right-code checks', async () => {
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
      expect(new Set(ids).size).toBe(10)
    }

    const oneUse = await createUser('one-use@example.test', true)
    const otpId = await requestOtp(oneUse.email)
    const code = await sentCode(otpId)
    const results = await Promise.all(Array.from({ length: 3 }, () => authWithOtp(otpId, code)))
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400, 400])
  }, 30000)

  it('keeps the license key of an unverified account after its first code sign-in', async () => {
    const user = await createUser('unverified@example.test', false)
    const otpId = await requestOtp(user.email)
    const code = await sentCode(otpId)

    expect(await wrongTries(otpId, 1)).toEqual([400])
    expect((await admin(`/api/collections/users/records/${user.id}`)).body.verified).toBe(false)

    expect((await authWithOtp(otpId, code)).status).toBe(200)
    expect((await admin(`/api/collections/users/records/${user.id}`)).body.verified).toBe(true)
    expect((await signInWithKey(user.email, user.password)).status).toBe(200)
  })

  it('records each sign-in method once, server-side, and blocks client writes to login_events', async () => {
    const user = await createUser('events@example.test', true)
    const events = async () =>
      (
        (await admin(`/api/collections/login_events/records?filter=${encodeURIComponent(`user="${user.id}"`)}`)).body
          .items as { method: string }[]
      )
        .map((item) => item.method)
        .sort()

    const keyAuth = await signInWithKey(user.email, user.password)
    expect(keyAuth.status).toBe(200)
    await signInWithKey(user.email, user.password)

    const typedId = await requestOtp(user.email)
    expect((await authWithOtp(typedId, await sentCode(typedId), undefined, '?via=otp')).status).toBe(200)
    const linkId = await requestOtp(user.email)
    expect((await authWithOtp(linkId, await sentCode(linkId), undefined, '?via=link')).status).toBe(200)
    expect(
      (await api('/api/collections/users/auth-refresh', { method: 'POST', token: keyAuth.body.token })).status
    ).toBe(200)

    expect(await events()).toEqual(['key', 'link', 'otp'])

    const clientWrite = await api('/api/collections/login_events/records', {
      body: { user: user.id, method: 'google' },
      token: keyAuth.body.token
    })
    expect(clientWrite.status).toBe(403)
    expect(await events()).toEqual(['key', 'link', 'otp'])
  })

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
      for (let i = 0; i < 6; i++) statuses.push((await api(path, { body: { otpId, password: '000000' } })).status)

      if (statuses.includes(400)) {
        served.push(path)
        expect({ path, statuses }).toEqual({ path, statuses: [400, 400, 400, 400, 400, 429] })
      } else {
        expect(statuses.every((s) => s === 404 || (s >= 300 && s < 400))).toBe(true)
      }
    }

    expect(served).toContain('/api/collections/users/%61uth-with-otp')
    expect(served).toContain('/api/collections/_pb_users_auth_/auth-with-otp')
  })

  it('answers like unknown emails when SMTP sending fails', async () => {
    const user = await createUser('send-fails@example.test', true)
    const setSmtp = (enabled: boolean) =>
      admin('/api/settings', { method: 'PATCH', body: { smtp: { enabled, host: '127.0.0.1', port: 1 } } })
    expect((await setSmtp(true)).status).toBe(200)

    try {
      for (const email of [user.email, 'nobody-send-fails@example.test']) {
        const ids: string[] = []
        for (let i = 0; i < 12; i++) {
          ids.push(await requestOtp(email))
          await wait(100)
        }
        expect(new Set(ids).size).toBe(10)
        expect(await wrongTries(ids[0]!, 6)).toEqual([400, 400, 400, 400, 400, 429])
      }
    } finally {
      await setSmtp(false)
    }
  }, 30000)

  it('caps DoS surfaces: ignores made-up ids and >255-char emails, refuses on full store, cleans expired entries', async () => {
    const counters = async () => (await api('/test/guard-counters')).body as { count: number; ips: number }
    const before = (await counters()).count

    for (let i = 0; i < 30; i++) expect((await authWithOtp(`madeup${i}`.padEnd(15, 'x'), '000000')).status).toBe(400)
    const longEmail = `${'a'.repeat(244)}@example.test`
    const longRes = await api('/api/collections/users/request-otp', { body: { email: longEmail } })
    expect([longEmail.length > 255, longRes.status, longRes.body.otpId]).toEqual([true, 400, undefined])
    expect((await counters()).count).toBe(before)

    // Full store refuses new codes for real and unknown emails while existing codes still work
    const user = await createUser('full-store@example.test', true)
    const earlierId = await requestOtp(user.email)
    expect((await api('/test/fill-store/100000', { method: 'POST' })).status).toBe(200)
    try {
      const snapshot = await counters()
      for (const email of [user.email, 'nobody-full-store@example.test']) {
        const res = await api('/api/collections/users/request-otp', { body: { email } })
        expect([res.status, res.body.otpId]).toEqual([429, undefined])
      }
      expect(await counters()).toEqual(snapshot)
      expect((await authWithOtp(earlierId, await sentCode(earlierId))).status).toBe(200)
    } finally {
      await api('/test/fill-store', { method: 'DELETE' })
    }
    expect(await requestOtp('nobody-full-store@example.test')).toMatch(/^[a-z0-9]{15}$/)

    // Cleanup cron removes expired entries and keeps live counters
    const runCleanup = async () => {
      expect((await admin('/api/crons/otpGuardCleanup', { method: 'POST' })).status).toBe(204)
      await wait(500)
    }
    const liveId = await requestOtp('nobody-live@example.test')
    expect(await wrongTries(liveId, 5)).toEqual([400, 400, 400, 400, 400])
    await runCleanup()
    const cleanBefore = await counters()

    await setOtpDuration(10)
    try {
      await requestOtp('nobody-cleanup@example.test')
      expect((await counters()).count).toBe(cleanBefore.count + 2)
      const ipsBefore = (await counters()).ips
      expect((await api('/test/seed/request-ip:old/601', { method: 'POST' })).status).toBe(200)
      expect((await api('/test/seed/code:ten-minutes-old/601', { method: 'POST' })).status).toBe(200)

      await wait(10_500)
      await runCleanup()

      expect((await counters()).count).toBe(cleanBefore.count + 1)
      expect((await counters()).ips).toBe(ipsBefore)
      expect((await authWithOtp(liveId, '000000')).status).toBe(429)
    } finally {
      await setOtpDuration(600)
    }
  }, 60000)

  it.each(['window-edge', 'in-flight'] as const)(
    'holds the per-IP limit across %s timing races',
    async (mode) => {
      const user = await createUser(`${mode}@example.test`, true)
      const accounts = [
        [user.email, `account:${user.id}`],
        [`nobody-${mode}@example.test`, `email:nobody-${mode}@example.test`]
      ] as const

      for (const [email, subject] of accounts) {
        const ip = nextIp()
        const otpId = await requestOtp(email)
        if (mode === 'window-edge') {
          expect((await api('/test/handler-delay/16000', { method: 'POST' })).status).toBe(200)
          expect(await wrongTries(otpId, 5, ip)).toEqual([400, 400, 400, 400, 400])
          expect((await api('/test/age', { body: { key: `ip:${subject}:${ip}`, seconds: 175 } })).status).toBe(200)
          expect((await authWithOtp(await requestOtp(email), '000000', ip)).status).toBe(429)
        } else {
          expect((await api('/test/handler-delay/5000', { method: 'POST' })).status).toBe(200)
          const stalled = authWithOtp(otpId, '000000', ip)
          await wait(500)
          expect((await api('/test/age', { body: { key: `ip:${subject}:${ip}`, seconds: 181 } })).status).toBe(200)
          expect(await wrongTries(otpId, 4, ip)).toEqual([400, 400, 400, 400])
          expect(await wrongTries(await requestOtp(email), 1, ip)).toEqual([429])
          expect((await stalled).status).toBe(400)
        }
      }
    },
    60000
  )

  it('judges live ids when its turn comes and expires unknown ids to the millisecond', async () => {
    const lifetime = 10_000
    const sleepUntil = (time: number) => wait(Math.max(0, time - Date.now()))
    const queuedUser = await createUser('queued@example.test', true)
    const slowUser = await createUser('queued-slow@example.test', true)
    const expiryUser = await createUser('expiry@example.test', true)

    await setOtpDuration(lifetime / 1000)
    try {
      for (const email of [queuedUser.email, 'nobody-queued@example.test']) {
        const ids: string[] = []
        for (let i = 0; i < 10; i++) ids.push(await requestOtp(email))
        await wait(lifetime - 1500)
        expect((await api('/test/save-delay/3000', { method: 'POST' })).status).toBe(200)
        const slow = requestOtp(slowUser.email)
        await wait(300)
        try {
          expect(ids).not.toContain(await requestOtp(email))
          await slow
        } finally {
          await api('/test/save-delay/0', { method: 'POST' })
        }
      }

      const emails = [expiryUser.email, 'nobody-expiry@example.test']
      const start = Math.ceil(Date.now() / 1000) * 1000 + 500
      await sleepUntil(start)

      const ids: string[][] = [[], []]
      for (const [index, email] of emails.entries()) {
        for (let i = 0; i < 10; i++) ids[index]!.push(await requestOtp(email))
        expect(await wrongTries(ids[index]![0]!, 5)).toEqual([400, 400, 400, 400, 400])
      }
      const lastIssued = Date.now()

      await sleepUntil(start + lifetime - 300)
      for (const [index, email] of emails.entries()) {
        expect((await authWithOtp(ids[index]![0]!, '000000')).status).toBe(429)
        expect(await requestOtp(email)).toBe(ids[index]![9])
      }

      await sleepUntil(lastIssued + lifetime + 700)
      for (const [index, email] of emails.entries()) {
        expect((await authWithOtp(ids[index]![0]!, '000000')).status).toBe(400)
        expect(ids[index]).not.toContain(await requestOtp(email))
      }
    } finally {
      await setOtpDuration(600)
    }
  }, 60000)

  it('limits code requests per IP, logs missing proxy headers, and logs hourly account lockouts', async () => {
    const user = await createUser('request-ip@example.test', true)
    const ip = nextIp()
    for (let i = 0; i < 30; i++) await requestOtp(`nobody-request-ip-${i}@example.test`, ip)
    for (const email of [user.email, 'nobody-request-ip@example.test']) {
      const res = await api('/api/collections/users/request-otp', { body: { email }, ip })
      expect([res.status, res.body.otpId]).toEqual([429, undefined])
    }
    expect(await requestOtp(user.email)).toMatch(/^[a-z0-9]{15}$/)

    // Missing proxy header: do not limit everyone together, and log the warning
    for (let i = 0; i < 31; i++) {
      const res = await api('/api/collections/users/request-otp', {
        body: { email: `nobody-no-proxy-${i}@example.test` },
        ip: null
      })
      expect(res.status).toBe(200)
    }

    // Trigger account hourly cap log
    const capped = await createUser('account-log@example.test', true)
    for (let i = 0; i < 3; i++) await wrongTries(await requestOtp(capped.email), 4)

    const proxyFilter = encodeURIComponent('message~"not limited per IP"')
    const capFilter = encodeURIComponent(`data.subject="account:${capped.id}"`)
    await expect
      .poll(async () => (await admin(`/api/logs?filter=${proxyFilter}`)).body.items.length, {
        timeout: 10000,
        interval: 500
      })
      .toBeGreaterThan(0)
    await expect
      .poll(
        async () => ((await admin(`/api/logs?filter=${capFilter}`)).body.items as { message: string }[])[0]?.message,
        {
          timeout: 10000,
          interval: 500
        }
      )
      .toBe('Code sign-in refused: the account reached its hourly limit')
  }, 60000)
})

describe.skipIf(!pocketBaseBin)('PocketBase hooks without otp_guard.js (throwaway PocketBase)', () => {
  let broken: PocketBase

  beforeAll(async () => {
    broken = await startPocketBase(['otp_guard.js'])
  }, 60000)

  afterAll(() => broken?.stop())

  it('fails closed on the code routes while leaving key sign-in, superuser API and realtime intact', async () => {
    const user = await createUser('no-guard@example.test', true, broken)

    expect((await signInWithKey(user.email, user.password, broken.url)).status).toBe(200)
    expect((await admin('/api/collections/users/records?perPage=1', {}, broken)).status).toBe(200)
    expect(await connectRealtime(broken.url)).toBe('PB_CONNECT')

    const req = await api('/api/collections/users/request-otp', { body: { email: user.email } }, broken.url)
    expect([req.status, req.body.otpId]).toEqual([400, undefined])

    const otp = await admin(
      '/api/collections/_otps/records',
      { body: { collectionRef: '_pb_users_auth_', recordRef: user.id, password: '123456' } },
      broken
    )
    expect(otp.status).toBe(200)
    expect((await authWithOtp(otp.body.id, '123456', undefined, '', broken.url)).status).toBe(400)
  })
})

// Read-only check of a released site: plain GET requests as a signed-out visitor.
// Usage: node scripts/test-live.mjs [address]
import { setTimeout as sleep } from 'node:timers/promises'
import sites from '../app/assets/lib/rule-34-shared-resources/src/supported-booru-list.json' with { type: 'json' }
import { disabledBooruDomains } from '../config/boorus.ts'
import { prefixedLocaleCodes, removedLocaleCodes } from '../config/i18n.ts'
import { project } from '../config/project.ts'
import { pageRouteRules } from '../config/route-rules.ts'

const base = new URL(process.argv[2] ?? project.urls.production)
const headers = { 'User-Agent': `R34App-live-test (+${project.social.github})` }
const failures = []

const fail = (page, expected, got) => failures.push(`${page}: expected ${expected}, got ${got}`)

async function get(path, status = 200, retry = true) {
  const url = new URL(path, base)
  let result
  try {
    const response = await fetch(url, {
      headers,
      redirect: status === 301 ? 'manual' : 'follow',
      signal: AbortSignal.timeout(10_000)
    })
    const type = response.headers.get('content-type') ?? 'no content type'
    const isText = /text|xml/.test(type)
    if (!isText) await response.body?.cancel()
    result = {
      url,
      status: response.status,
      type,
      headers: response.headers,
      body: isText ? await response.text() : ''
    }
  } catch (error) {
    result = { url, status: error.cause?.code ?? error.name, type: 'nothing', body: '' }
  }
  if (result.status === status || !retry) return result
  const retryAfter = Number(result.headers?.get('retry-after')) || 0
  await sleep(Math.min(Math.max(retryAfter, 3), 20) * 1000)
  return get(path, status, false)
}

// At most 6 requests at a time
async function each(items, task) {
  const queue = [...items]
  const worker = async () => {
    while (queue.length) await task(queue.shift())
  }
  await Promise.all(Array.from({ length: 6 }, worker))
}

// Tags with their attributes in any order. Script bodies and comments are not markup
function tags(html, name) {
  const markup = html.replace(/<!--[\s\S]*?-->|(?<=<script\b[^>]*>)[\s\S]*?(?=<\/script>)/g, '')
  return [...markup.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'g'))].map(([tag]) =>
    Object.fromEntries(
      [...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value.replaceAll('&amp;', '&')])
    )
  )
}

const prerendered = Object.keys(pageRouteRules).filter((path) => pageRouteRules[path].prerender)
const pages = ['/', ...prerendered, '/posts/rule34.xxx', `/${prefixedLocaleCodes[0]}/premium`]
// rule34.paheal.net has no posts for the default tag
const tagPages = sites
  .filter(({ domain }) => !disabledBooruDomains.includes(domain))
  .map(({ domain }) => `/posts/${domain}/${domain === 'rule34.paheal.net' ? 'Hatsune_Miku' : 'breasts'}`)

const pictures = new Map() // address → the pages that name it
const assets = new Map()
const note = (map, address, page) => map.set(address, [...(map.get(address) ?? []), page])
const statuses = []

await each([...pages, ...tagPages], async (page) => {
  const { url, status, body } = await get(page)
  statuses.push(status)
  if (status !== 200) return fail(page, 'code 200', status)

  const head = body.split('</head>')[0]
  const ogImages = tags(head, 'meta').filter((meta) => meta.property === 'og:image')
  for (const { content } of ogImages) note(pictures, new URL(content, url).href, `${page} (og:image)`)

  const script = tags(body, 'script').find((tag) => tag.src && new URL(tag.src, url).origin === url.origin)?.src
  const style = tags(body, 'link').find((tag) => tag.rel === 'stylesheet')?.href
  for (const [kind, file] of Object.entries({ script, stylesheet: style }))
    if (file) note(assets, new URL(file, url).href, page)
    else fail(page, `a ${kind} file`, 'none')

  if (tagPages.includes(page)) {
    const [picture] = tags(body.match(/<figure[\s\S]*?<\/figure>/)?.[0] ?? '', 'img')
    if (!picture?.src) return fail(page, 'posts with a picture in the HTML', 'none')
    return note(pictures, new URL(picture.src, url).href, `${page} (first picture)`)
  }

  const canonicals = tags(head, 'link').filter((link) => link.rel === 'canonical')
  const canonical = canonicals.map((link) => link.href).join(' ')
  if (!/<title>[^<]+<\/title>/.test(head)) fail(page, 'a title', 'none')
  if (canonicals.length !== 1 || !canonical.startsWith(`${project.urls.production.origin}/`))
    fail(page, `one canonical on ${project.urls.production.origin}`, canonical || 'none')
  if (ogImages.length !== 1) fail(page, 'one og:image', ogImages.length)
  const local = head.match(/[^"'\s]*localhost[^"'\s<]*/)?.[0]
  if (local) fail(page, 'no localhost in the head', local)
})

if (statuses.every((status) => status === 403)) {
  console.error(`cannot check from this network: ${base.origin} answers 403 to every page`)
  process.exit(1)
}

await each(pictures, async ([address, namedBy]) => {
  const { status, type } = await get(address)
  if (status !== 200 || !type.startsWith('image/'))
    for (const page of namedBy) fail(page, 'code 200 and an image', `${status} ${type} from ${address}`)
})

await each(assets, async ([address, namedBy]) => {
  const { status } = await get(address)
  if (status !== 200) for (const page of namedBy) fail(page, `code 200 for ${address}`, status)
})

const robots = await get('/robots.txt')
if (robots.status !== 200 || !robots.body.includes('Sitemap:'))
  fail('/robots.txt', 'code 200 with a sitemap line', robots.status)

const sitemap = await get('/sitemap.xml')
if (sitemap.status !== 200 || !/<(urlset|sitemapindex)\b/.test(sitemap.body))
  fail('/sitemap.xml', 'code 200 with a sitemap', `${sitemap.status} ${sitemap.type}`)

const retired = `/${removedLocaleCodes[0]}/premium`
const redirect = await get(retired, 301)
const location = redirect.headers?.get('location')
if (redirect.status !== 301 || !location || new URL(location, base).href !== new URL('/premium', base).href)
  fail(retired, 'code 301 to /premium', `${redirect.status} ${location ?? ''}`)

const unknown = await get('/posts/unknown.invalid', 404)
if (unknown.status !== 404) fail('/posts/unknown.invalid', 'code 404', unknown.status)

for (const failure of failures) console.error(`FAIL ${failure}`)
console.log(`${base.origin}: ${failures.length ? `${failures.length} failed` : 'all checks passed'}`)
process.exitCode = failures.length ? 1 : 0

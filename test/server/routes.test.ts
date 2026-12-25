import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { $fetch, fetch, setup } from '@nuxt/test-utils'
import { describe, expect, it } from 'vitest'
import { defaultLocale, locales, prefixedLocaleCodes, removedLocaleCodes } from '../../config/i18n'
import { project } from '../../config/project'
import { serverSetupConfig } from '../helper'

describe('Server & Nitro Routes', async () => {
  await setup(serverSetupConfig)

  describe('Booru API test mocks', () => {
    it('serves the first posts page from the local Nitro mock', async () => {
      const response = await $fetch<{ data: Array<{ id: number }>; links: { self: string; next: string } }>(
        '/booru/gelbooru/posts?baseEndpoint=safebooru.org&pageID=0&limit=30'
      )

      expect(response.data).toHaveLength(30)
      expect(response.data[0]?.id).toBe(4414654)
      expect(response.links.self).toContain('/booru/gelbooru/posts?')
      expect(response.links.next).toContain('pageID=1')
    })

    it('preserves tags in localized pagination links', async () => {
      const response = await $fetch<{ links: { self: string; next: string } }>(
        '/booru/gelbooru/posts?baseEndpoint=safebooru.org&pageID=0&limit=30&tags=hair_bun'
      )

      expect(response.links.self).toContain('tags=hair_bun')
      expect(response.links.next).toContain('tags=hair_bun')
    })
  })

  describe('Cross-origin embedder policy', () => {
    // The sandbox button frames the booru's file; under COEP the browser blocks any cross-origin frame that doesn't opt in
    const mediaRoutes = ['/posts/rule34.xxx', '/es/posts/rule34.xxx', '/premium/saved-posts/rule34.xxx']

    it.each(mediaRoutes)('does not send COEP on %s', async (path) => {
      const response = await fetch(path)

      expect(response.status).toBe(200)
      expect(response.headers.get('cross-origin-embedder-policy')).toBeNull()
    })

    it('keeps COEP on the other pages', async () => {
      const response = await fetch('/legal')

      expect(response.headers.get('cross-origin-embedder-policy')).toBe('credentialless')
    })
  })

  describe('i18n messages', () => {
    // Same digest the i18n module puts in the messages URL: sha256 of the sorted locale files
    function currentMessagesHash() {
      const hash = createHash('sha256')
      const directory = fileURLToPath(new URL('../../i18n/locales', import.meta.url))

      for (const file of readdirSync(directory).sort()) hash.update(readFileSync(join(directory, file)))

      return hash.digest('hex').slice(0, 8)
    }

    it('serves the messages of the current build and rejects any other version', async () => {
      // The route ignores the hash it is given, so a rollout could cache another build's messages as immutable
      const current = await fetch(`/_i18n/${currentMessagesHash()}/en/messages.json`)
      expect(current.status).toBe(200)
      expect(JSON.stringify(await current.json())).toContain('viewInSandbox')

      const stale = await fetch('/_i18n/00000000/en/messages.json')
      expect(stale.status).toBe(404)
      expect(stale.headers.get('cache-control')).toBe('no-store')
    })
  })

  describe('Sitemap', () => {
    function getLocs(xml: string): string[] {
      return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1] ?? '')
    }

    async function getSitemapLocs(path: string): Promise<string[]> {
      const xml = await $fetch<string>(path)
      const locs = getLocs(xml)
      const childSitemapPaths = locs
        .filter((loc) => loc.endsWith('.xml'))
        .map((loc) => URL.parse(loc))
        .filter((url): url is URL => url !== null)
        .map((url) => `${url.pathname}${url.search}`)

      if (childSitemapPaths.length === 0) {
        return locs
      }

      const childLocs = await Promise.all(childSitemapPaths.map((childPath) => getSitemapLocs(childPath)))
      return childLocs.flat()
    }

    it('does not duplicate locale prefixes in generated URLs', async () => {
      const locs = await getSitemapLocs('/sitemap.xml')

      expect(locs.length).toBeGreaterThan(0)

      for (const localeCode of prefixedLocaleCodes) {
        expect(locs.some((loc) => URL.parse(loc)?.pathname.startsWith(`/${localeCode}/`) ?? false)).toBe(true)
        expect(locs.some((loc) => URL.parse(loc)?.pathname.includes(`/${localeCode}/${localeCode}/`) ?? false)).toBe(
          false
        )
      }
    })

    it('excludes ad debug routes', async () => {
      const locs = await getSitemapLocs('/sitemap.xml')

      expect(locs.some((loc) => URL.parse(loc)?.pathname.startsWith('/__ad-debug/') ?? false)).toBe(false)
    })

    it('excludes utility and account routes across all locales while keeping /premium', async () => {
      const locs = await getSitemapLocs('/sitemap.xml')
      const pathnames = locs.map((loc) => URL.parse(loc)?.pathname ?? '')

      expect(pathnames).toContain('/premium')

      const excludedSuffixes = [
        '/settings',
        '/premium/sign-in',
        '/premium/forgot-password',
        '/premium/dashboard',
        '/premium/backup',
        '/premium/tag-collections',
        '/premium/additional-boorus',
        '/premium/saved-posts'
      ]

      for (const suffix of excludedSuffixes) {
        expect(
          pathnames.some(
            (pathname) => pathname === suffix || pathname.endsWith(suffix) || pathname.includes(`${suffix}/`)
          ),
          `expected ${suffix} to be excluded from sitemap`
        ).toBe(false)
      }
    })
  })

  describe('Utility page noindex headers', () => {
    it.each([
      '/settings',
      '/es/settings',
      '/premium/sign-in',
      '/es/premium/sign-in',
      '/premium/forgot-password',
      '/premium/dashboard',
      '/premium/backup'
    ])('sends X-Robots-Tag: noindex, nofollow on %s', async (path) => {
      const response = await fetch(path)

      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    })

    it('does not noindex /premium landing page', async () => {
      const response = await fetch('/premium')

      expect(response.headers.get('x-robots-tag')).toBeNull()
    })
  })

  describe('Child-safety hard-blocked tags SSR & headers', () => {
    it.each([
      '/posts/gelbooru.com/loli',
      '/posts/rule34.xxx?tags=cub_penetrated',
      '/posts/rule34.xxx?tags=loli*',
      '/posts/rule34.xxx?tags=~loli',
      '/posts/rule34.xxx?tags=~loli|~shota',
      '/posts/rule34.xxx?tags=loli~shota',
      '/posts/rule34.xxx?tags={loli~shota}',
      '/posts/rule34.xxx?tags=solo{loli}',
      '/posts/rule34.xxx?tags=loli*girl',
      '/posts/rule34.xxx?tags=*loli*girl*',
      '/posts/rule34.xxx/loli*',
      '/posts/rule34.xxx/~loli',
      '/posts/rule34.xxx/solo~loli',
      '/posts/rule34.xxx/loli*girl',
      '/posts/rule34.xxx/solo%7Cloli',
      '/posts/rule34.xxx/solo%20loli',
      '/Posts/rule34.xxx/loli',
      '/posts/rule34.xxx/lion_cub',
      '/posts/rule34.xxx/babyfur',
      '/posts/rule34.xxx?tags=minor_incest',
      '/posts/rule34.xxx/young_sheldon',
      '/posts/rule34.xxx?tags=nekololisama',
      '/es/posts/rule34.xxx/onii-shota',
      '/posts/e621.net/naomi_(cub_quest_awful_babysitter)'
    ])('sends X-Robots-Tag: noindex, nofollow on %s', async (path) => {
      const response = await fetch(path, { redirect: 'manual' })

      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    })

    it.each([
      '/posts/rule34.xxx/ada_wong',
      '/posts/rule34.xxx/hololive',
      '/posts/rule34.xxx/aizawa_shota',
      '/posts/rule34.xxx?tags=naruto|-loli'
    ])('does not send X-Robots-Tag on clean or allowlisted route %s', async (path) => {
      const response = await fetch(path, { redirect: 'manual' })

      expect(response.headers.get('x-robots-tag')).toBeNull()
    })

    it('renders zero posts and noindex meta on hard-blocked tag landing pages', async () => {
      const response = await fetch('/posts/gelbooru.com/loli')
      const html = await response.text()

      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
      expect(html).toContain('content="noindex, nofollow"')
      expect(html).not.toContain('#4414654')
    })

    it('filters hard-blocked posts out of SSR HTML and JSON-LD on normal tag landing pages', async () => {
      const html = await $fetch<string>('/posts/rule34.xxx/mixed_hard_blocked_test')

      // Post 4414654 is tagged with `loli` in the mock; the remaining posts stay rendered.
      expect(html).not.toContain('#4414654')
      expect(html).toContain('#4414653')
    })
  })

  describe('Uppercase rule34.xxx path tag redirect', () => {
    it.each([
      ['/posts/rule34.xxx/Ada_Wong', '/posts/rule34.xxx/ada_wong'],
      ['/es/posts/rule34.xxx/Roblox?utm_source=test', '/es/posts/rule34.xxx/roblox?utm_source=test'],
      ['/posts/rule34.xxx/Loli', '/posts/rule34.xxx/loli']
    ])('returns 301 from %s to %s', async (from, to) => {
      const response = await fetch(from, { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe(to)
    })

    it.each(['/posts/rule34.xxx/ada_wong', '/posts/rule34.xxx/100%25', '/posts/rule34.paheal.net/Cub'])(
      'does not redirect %s',
      async (path) => {
        const response = await fetch(path, { redirect: 'manual' })

        expect(response.status).not.toBe(301)
      }
    )
  })

  describe('SFW booru SEO titles and descriptions', () => {
    function getTitle(html: string): string {
      return html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? ''
    }

    function getDescription(html: string): string {
      return (
        html.match(/<meta\b(?=[^>]*\bname=["']description["'])(?=[^>]*\bcontent=["']([^"']+)["'])[^>]*>/i)?.[1] ?? ''
      )
    }

    it('uses neutral SFW title, description, and body copy on safebooru.org pages', async () => {
      for (const path of ['/posts/safebooru.org/1girl', '/posts/safebooru.org?tags=1girl', '/posts/safebooru.org']) {
        const html = await $fetch<string>(path)
        const title = getTitle(html)
        const pageTitleSegment = title.split(' | ')[0] ?? title
        const description = getDescription(html)
        const mainHtml = html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? ''

        expect(pageTitleSegment.toLowerCase(), path).not.toMatch(/hentai|porn|rule 34/)
        expect(description.toLowerCase(), path).not.toMatch(/hentai|porn|rule 34/)
        expect(mainHtml.toLowerCase(), path).not.toMatch(/hentai|porn|rule 34/)
        expect(title, path).toContain('safebooru.org')
        expect(html, path).toContain('name="rating" content="adult"')
      }
    })

    it('keeps NSFW title and description on e621.net tag landing pages', async () => {
      const html = await $fetch<string>('/posts/e621.net/solo')

      expect(getTitle(html).toLowerCase()).toContain('rule 34 hentai')
      expect(getDescription(html).toLowerCase()).toContain('hentai porn')
    })
  })

  describe('SEO canonical URLs', () => {
    /** Extract canonical href from SSR HTML. */
    function getCanonical(html: string): string | null {
      const m = html.match(/<link\b(?=[^>]*\brel=["']canonical["'])(?=[^>]*\bhref=["']([^"']+)["'])[^>]*>/i)
      return m?.[1] ?? null
    }

    /** Extract og:image content from SSR HTML. */
    function getOgImage(html: string): string | null {
      const m = html.match(/<meta\b(?=[^>]*\bproperty=["']og:image["'])(?=[^>]*\bcontent=["']([^"']+)["'])[^>]*>/i)
      return m?.[1] ?? null
    }

    function getJsonLd(html: string): Array<Record<string, unknown>> {
      return [
        ...html.matchAll(/<script\b(?=[^>]*\btype=["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script>/gi)
      ].map((match) => JSON.parse(match[1] ?? '{}') as Record<string, unknown>)
    }

    function getGraphNodes(jsonLd: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
      return jsonLd.flatMap((script) => {
        const graph = script['@graph']
        return Array.isArray(graph) ? (graph as Array<Record<string, unknown>>) : [script]
      })
    }

    function getBreadcrumbItemUrls(breadcrumb: Record<string, unknown>): string[] {
      const items = breadcrumb.itemListElement

      if (!Array.isArray(items)) return []

      return items
        .map((item) => {
          if (typeof item !== 'object' || item === null || !('item' in item)) return null

          const itemUrl = item.item

          if (typeof itemUrl === 'string') return itemUrl

          if (
            typeof itemUrl === 'object' &&
            itemUrl !== null &&
            '@id' in itemUrl &&
            typeof itemUrl['@id'] === 'string'
          ) {
            return itemUrl['@id']
          }

          return null
        })
        .filter((itemUrl): itemUrl is string => itemUrl !== null)
    }

    it('canonicalizes simple single-tag posts queries to tag landing pages', async () => {
      const html = await $fetch<string>('/posts/e621.net?tags=solo')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/e621.net/solo`)
    })

    it('canonicalizes uppercase rule34.xxx single-tag queries to lowercase landing pages', async () => {
      const html = await $fetch<string>('/posts/rule34.xxx?tags=Ada_Wong')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/rule34.xxx/ada_wong`)
    })

    it('canonicalizes danbooru posts queries to tag landing pages', async () => {
      const html = await $fetch<string>('/posts/danbooru.donmai.us?tags=genshin_impact')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/danbooru.donmai.us/genshin_impact`)
    })

    it('encodes pipe characters in tags', async () => {
      const html = await $fetch<string>('/posts/e621.net?tags=bored%7Ccum%7C-white_fur')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/e621.net?tags=bored%7Ccum%7C-white_fur`)
    })

    it('uses posts query canonicals for paginated tag pages', async () => {
      const html = await $fetch<string>('/posts/e621.net?page=4&tags=1girl')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/e621.net?tags=1girl`)
    })

    it('strips all params when tags is absent', async () => {
      const html = await $fetch<string>('/posts/e621.net?page=4')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/posts/e621.net`)
    })

    it('does not append tags to non-posts pages', async () => {
      const html = await $fetch<string>('/?tags=solo')

      expect(getCanonical(html)).toBe(`${project.urls.production.origin}/`)
    })

    it('includes alternate hreflang links for all locales', async () => {
      const html = await $fetch<string>('/es/posts/e621.net?tags=solo')

      const alternateTags = html.match(/<link\b(?=[^>]*\brel=["']alternate["'])[^>]*>/gi) || []
      const alternates = alternateTags
        .map((tag) => ({
          hreflang: tag.match(/hreflang=["']([^"']+)["']/)?.[1],
          href: tag.match(/href=["']([^"']+)["']/)?.[1]
        }))
        .filter(
          (alternate): alternate is { hreflang: string; href: string } => !!alternate.hreflang && !!alternate.href
        )

      expect(alternates).toHaveLength(new Set(alternates.map((alternate) => alternate.hreflang)).size)
      const alternatesByLang = new Map(alternates.map((alternate) => [alternate.hreflang, alternate.href]))

      const expectedByLang = new Map<string, string>()

      for (const locale of locales) {
        const prefix = locale.code === defaultLocale ? '' : `/${locale.code}`
        const expectedHref = `${project.urls.production.origin}${prefix}/posts/e621.net?tags=solo`
        expectedByLang.set(locale.code, expectedHref)
        expectedByLang.set(locale.language, expectedHref)
      }

      expectedByLang.set('x-default', `${project.urls.production.origin}/posts/e621.net?tags=solo`)

      expect([...alternatesByLang.keys()].sort()).toEqual([...expectedByLang.keys()].sort())

      for (const [hreflang, expectedHref] of expectedByLang.entries()) {
        expect(alternatesByLang.get(hreflang)).toBe(expectedHref)
      }
    })

    describe('OG image', () => {
      it('has an absolute og:image on the home page', async () => {
        const html = await $fetch<string>('/')

        const ogImage = getOgImage(html)
        expect(ogImage).toBeTruthy()
        expect(ogImage).toMatch(/^https?:\/\//)
      })

      it('has an absolute og:image on posts pages', async () => {
        const html = await $fetch<string>('/posts/e621.net?tags=solo')

        const ogImage = getOgImage(html)
        expect(ogImage).toBeTruthy()
        expect(ogImage).toMatch(/^https?:\/\//)
      })

      it('has only one og:image tag on posts pages', async () => {
        const html = await $fetch<string>('/posts/e621.net?tags=solo')

        const matches = html.match(/<meta\b[^>]*\bproperty=["']og:image["']/gi)
        expect(matches?.length ?? 0).toBe(1)
      })

      it('has only one og:image tag', async () => {
        const html = await $fetch<string>('/')

        const matches = html.match(/<meta\b[^>]*\bproperty=["']og:image["']/gi)
        expect(matches?.length ?? 0).toBe(1)
      })
    })

    describe('Schema.org', () => {
      it('renders a single JSON-LD script on tag landing pages', async () => {
        const html = await $fetch<string>('/posts/e621.net/solo')
        const jsonLd = getJsonLd(html)

        expect(jsonLd).toHaveLength(1)
        expect(getGraphNodes(jsonLd).map((node) => node['@type'])).toContain('BreadcrumbList')
      })

      it('keeps breadcrumb item URLs production-canonical and locale-aware', async () => {
        const html = await $fetch<string>('/es/posts/e621.net/solo')
        const breadcrumbs = getGraphNodes(getJsonLd(html)).filter((node) => node['@type'] === 'BreadcrumbList')

        expect(breadcrumbs).toHaveLength(1)

        const itemUrls = getBreadcrumbItemUrls(breadcrumbs[0]!)

        expect(itemUrls.length).toBeGreaterThan(0)
        expect(itemUrls).toEqual([
          `${project.urls.production.origin}/es`,
          `${project.urls.production.origin}/es/posts/e621.net`,
          `${project.urls.production.origin}/es/posts/e621.net/solo`
        ])
      })
    })
  })

  describe('redirect removed locales middleware', () => {
    it.each(removedLocaleCodes.map((locale) => [locale, `/posts/rule34.xxx`]))(
      'returns 301 for /%s/posts/...',
      async (locale, suffix) => {
        const response = await fetch(`/${locale}${suffix}`, { redirect: 'manual' })

        expect(response.status).toBe(301)
        expect(response.headers.get('location')).toBe(suffix)
      }
    )

    it('preserves query strings on 301 redirects', async () => {
      const response = await fetch('/th/posts/e621.net?tags=1girl', { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe('/posts/e621.net?tags=1girl')
    })

    it('omits hash fragments from redirect targets', async () => {
      const response = await fetch('/th/posts/e621.net?tags=1girl#media', { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe('/posts/e621.net?tags=1girl')
    })

    it('redirects retired locale home prefixes to /', async () => {
      const response = await fetch('/hi/', { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe('/')
    })

    it('normalizes double slashes after stripping the locale prefix', async () => {
      const response = await fetch('/pl//posts/rule34.xxx', { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe('/posts/rule34.xxx')
    })

    it('does not redirect paths that merely contain retired locale codes', async () => {
      const response = await fetch('/posts/thighhighs', { redirect: 'manual' })

      expect(response.status).not.toBe(301)
    })

    it('does not redirect active locale prefixes', async () => {
      const response = await fetch('/ru/posts/rule34.xxx', { redirect: 'manual' })

      expect(response.status).not.toBe(301)
    })
  })

  describe('redirect renamed boorus middleware', () => {
    // e6ai.net became floofgens.net (same posts, IDs and tags); its indexed URLs must not 404
    it.each([
      ['/posts/e6ai.net', '/posts/floofgens.net'],
      ['/posts/e6ai.net?tags=lany_katt', '/posts/floofgens.net?tags=lany_katt'],
      ['/posts/e6ai.net/lorna_(terrible_mouse)', '/posts/floofgens.net/lorna_(terrible_mouse)'],
      ['/posts/e6ai.net/gta6?page=2', '/posts/floofgens.net/gta6?page=2'],
      ...prefixedLocaleCodes.map((locale) => [`/${locale}/posts/e6ai.net/gta6`, `/${locale}/posts/floofgens.net/gta6`])
    ])('returns 301 for %s', async (path, location) => {
      const response = await fetch(path, { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe(location)
    })

    // e926.net was removed; its owner-chosen successor is e621.net
    it.each([
      ['/posts/e926.net', '/posts/e621.net'],
      ['/posts/e926.net?tags=lany_katt', '/posts/e621.net?tags=lany_katt'],
      ['/posts/e926.net/solo', '/posts/e621.net/solo'],
      ['/posts/e926.net/solo?page=2', '/posts/e621.net/solo?page=2'],
      ...prefixedLocaleCodes.map((locale) => [`/${locale}/posts/e926.net/solo`, `/${locale}/posts/e621.net/solo`])
    ])('returns 301 for %s', async (path, location) => {
      const response = await fetch(path, { redirect: 'manual' })

      expect(response.status).toBe(301)
      expect(response.headers.get('location')).toBe(location)
    })

    it.each([
      ['e6ai.net', 'floofgens.net'],
      ['e926.net', 'e621.net']
    ])('redirects retired-locale %s URLs in two hops', async (from, to) => {
      const first = await fetch(`/th/posts/${from}/solo?page=2`, { redirect: 'manual' })

      expect(first.status).toBe(301)
      expect(first.headers.get('location')).toBe(`/posts/${from}/solo?page=2`)

      const second = await fetch(first.headers.get('location')!, { redirect: 'manual' })

      expect(second.status).toBe(301)
      expect(second.headers.get('location')).toBe(`/posts/${to}/solo?page=2`)
    })

    it('does not redirect other boorus or lookalike domains', async () => {
      for (const path of [
        '/posts/floofgens.net',
        '/posts/e621.net',
        '/posts/e6ai.network',
        '/posts/e926.network',
        '/posts/rule34.xxx/e6ai.net',
        '/posts/rule34.xxx/e926.net'
      ]) {
        const response = await fetch(path, { redirect: 'manual' })

        expect(response.status, path).not.toBe(301)
      }
    })
  })
})

/**
 * Test-only Nitro plugin: mocks booru API endpoints so SSR tests
 * don't hit the real API. Injected via $test.nitro.plugins in nuxt.config.
 */
import { createError, defineEventHandler, getRequestURL } from 'h3'
import {
  mockPostsPage0,
  mockPostsPage1,
  mockPostsPageWithOfflineMedia,
  mockPostsPageWithUnknownMedia,
  mockPostsPageWithE621Video,
  mockPostsPageWithVideoMedia,
  mockPostsPageWithMultipleVideos,
  mockPostsPageWithoutResults
} from '../pages/posts.mock-data'

export const validPocketbaseToken = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  'eyJleHAiOjQxMDI0NDQ4MDAsImlkIjoidGVzdC11c2VyIn0',
  'signature'
].join('.')

export const authRecord = {
  id: 'test-user',
  email: 'test@example.com',
  username: 'test-user',
  subscription_expires_at: '2099-12-31T00:00:00.000Z'
}

const queryParamsToPreserve = ['baseEndpoint', 'limit', 'tags', 'order', 'rating', 'score', 'httpScheme']

type NitroPlugin = (nitroApp: unknown) => unknown

const defineNitroPluginSafe =
  typeof defineNitroPlugin === 'function' ? defineNitroPlugin : <T extends NitroPlugin>(plugin: T) => plugin

function localizeMockPageLinks<T extends { links: Record<string, string | null> }>(page: T, requestUrl: URL): T {
  const localizedPage = structuredClone(page)

  localizedPage.links = Object.fromEntries(
    Object.entries(localizedPage.links).map(([key, href]) => {
      if (!href) {
        return [key, href]
      }

      const localizedHref = new URL(href)
      localizedHref.protocol = requestUrl.protocol
      localizedHref.host = requestUrl.host

      for (const param of queryParamsToPreserve) {
        const value = requestUrl.searchParams.get(param)

        if (value == null || value === '') {
          localizedHref.searchParams.delete(param)
        } else {
          localizedHref.searchParams.set(param, value)
        }
      }

      return [key, `${localizedHref.pathname}${localizedHref.search}${localizedHref.hash}`]
    })
  ) as T['links']

  return localizedPage
}

/** Tags the first `count` posts as AI generated, so the AI blocklist hides them. */
function withAiGeneratedPosts(page: typeof mockPostsPage0, count: number) {
  const taggedPage = structuredClone(page)

  for (const post of taggedPage.data.slice(0, count)) {
    post.tags.general.push('ai_generated')
  }

  return taggedPage
}

type MockPostTags = (typeof mockPostsPage0.data)[number]['tags']

function withCategorizedFirstPostTags<T extends { data: Array<{ tags: MockPostTags }> }>(
  page: T,
  tags: Partial<MockPostTags>
): T {
  const taggedPage = structuredClone(page)
  const firstPost = taggedPage.data[0]

  if (firstPost) {
    firstPost.tags = {
      ...firstPost.tags,
      ...tags
    }
  }

  return taggedPage
}

const categorizedMockBoorus = new Set(['rule34.xxx', 'danbooru.donmai.us', 'e621.net'])

const categorizedMockTags: Record<string, Partial<MockPostTags>> = {
  hatsune_miku: {
    character: ['hatsune_miku'],
    copyright: ['vocaloid'],
    artist: ['sakimichan'],
    meta: ['animated']
  },
  fortnite: {
    character: ['lynx_(fortnite)'],
    copyright: ['fortnite'],
    artist: ['sakimichan'],
    meta: ['highres']
  },
  sakimichan: {
    character: ['hatsune_miku'],
    copyright: ['vocaloid'],
    artist: ['sakimichan']
  },
  animated: {
    character: ['hatsune_miku'],
    copyright: ['vocaloid'],
    meta: ['animated']
  },
  general_tag_test: {
    character: ['hatsune_miku'],
    copyright: ['vocaloid'],
    general: ['general_tag_test', '1girl']
  }
}

function resolveMockPostsPage(requestUrl: URL) {
  const tags = requestUrl.searchParams.get('tags')
  const pageID = requestUrl.searchParams.get('pageID') ?? '0'
  const baseEndpoint = requestUrl.searchParams.get('baseEndpoint')

  if (tags && baseEndpoint && categorizedMockBoorus.has(baseEndpoint) && tags in categorizedMockTags) {
    const basePage =
      pageID === '1'
        ? {
            ...mockPostsPage1,
            links: {
              ...mockPostsPage1.links,
              next: null
            }
          }
        : mockPostsPage0

    return withCategorizedFirstPostTags(basePage, categorizedMockTags[tags]!)
  }

  if ((tags === 'ai_first_post_test' || tags === 'ai_whole_page_test') && pageID !== '1') {
    return withAiGeneratedPosts(mockPostsPage0, tags === 'ai_first_post_test' ? 1 : mockPostsPage0.data.length)
  }

  if (tags === 'ai_generated') {
    return withAiGeneratedPosts(mockPostsPage0, mockPostsPage0.data.length)
  }

  if (tags === 'empty_test') {
    return mockPostsPageWithoutResults
  }

  if (tags === 'rate_limited_502_test') {
    throw createError({
      statusCode: 502,
      statusMessage: 'Bad Gateway',
      message: 'Upstream booru rate limited',
      data: {
        statusCode: 502,
        error: 'Bad Gateway',
        message: 'Upstream booru rate limited',
        upstreamStatusCode: 429
      }
    })
  }

  if (tags === 'client_429_test') {
    throw createError({
      statusCode: 429,
      statusMessage: 'Too Many Requests',
      message: 'Too Many Requests',
      data: {
        statusCode: 429,
        message: 'Too Many Requests'
      }
    })
  }

  if (tags === 'offline_test') {
    return mockPostsPageWithOfflineMedia
  }

  if (tags === 'video_test') {
    return requestUrl.searchParams.get('baseEndpoint') === 'e621.net'
      ? mockPostsPageWithE621Video
      : mockPostsPageWithVideoMedia
  }

  if (tags === 'multi_video_test') {
    return mockPostsPageWithMultipleVideos
  }

  if (tags === 'unknown_media_test') {
    return mockPostsPageWithUnknownMedia
  }

  if (tags === '1girl') {
    return {
      ...mockPostsPage1,
      links: {
        ...mockPostsPage1.links,
        next: null
      }
    }
  }

  if (tags === 'hair_bun') {
    if (pageID === '1') {
      return {
        ...mockPostsPage1,
        links: {
          ...mockPostsPage1.links,
          next: null
        }
      }
    }

    return mockPostsPage0
  }

  if (pageID === '1') {
    return {
      ...mockPostsPage1,
      links: {
        ...mockPostsPage1.links,
        next: null
      }
    }
  }

  return mockPostsPage0
}

export default defineNitroPluginSafe((nitroApp) => {
  nitroApp.router.use(
    '/booru/**',
    defineEventHandler((event) => {
      const requestUrl = getRequestURL(event)

      if (requestUrl.pathname.endsWith('/posts')) {
        return localizeMockPageLinks(resolveMockPostsPage(requestUrl), requestUrl)
      }

      if (requestUrl.pathname.endsWith('/tags')) {
        return []
      }

      // Any other /booru/* path returns 404.
      // If a test hits this, add the missing endpoint above.
      throw createError({ statusCode: 404, statusMessage: 'Not Found' })
    })
  )

  nitroApp.router.use(
    '/api/collections/users/auth-refresh**',
    defineEventHandler(() => {
      return {
        token: validPocketbaseToken,
        record: authRecord
      }
    })
  )
})

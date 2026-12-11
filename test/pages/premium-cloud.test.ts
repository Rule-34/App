import { describe, expect, it } from 'vitest'
import { setup, url } from '@nuxt/test-utils'
import { mockPostsPage0 } from './posts.mock-data'
import { defaultSetupConfig, useTrackedPageFactory } from '../helper'
import { addPocketBaseAuthCookie, createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'
import type { IPocketbasePost } from '../../app/assets/js/pocketbase.dto'

type MatomoWindow = Window & { _paq?: unknown[][] }

const firstMockPost = mockPostsPage0.data[0]!
const firstSavedPostRecord = pocketBaseRecordFromPost(firstMockPost, 'safebooru.org')
const firstSavedPostSummary = {
  id: firstSavedPostRecord.id!,
  original_id: firstSavedPostRecord.original_id,
  original_domain: firstSavedPostRecord.original_domain
}

describe('Premium cloud flows', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  it('signs in from a license link and lands on the Premium dashboard experience', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState()

    await mockPocketBase(page, pocketBase)
    await page.goto(url('/premium/sign-in?license=test-license'), { waitUntil: 'domcontentloaded' })

    await page.waitForURL(/\/premium\/dashboard\?initialLogin=true/, { timeout: 10000 })
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor({ state: 'visible', timeout: 10000 })

    expect(pocketBase.requests).toContain('POST /api/collections/users/auth-with-password')
  }, 20000)

  describe('Matomo tracking of license links', () => {
    async function openAndTrack(path: string, failSignIn: boolean, referer?: string) {
      const page = await createTrackedPage()
      const pocketBase = createPocketBaseMockState()

      await page.route('https://matomo.akbal.dev/**', (route) => route.abort())
      await mockPocketBase(page, pocketBase)

      if (failSignIn) {
        await page.route('**/api/collections/users/auth-with-password', (route) =>
          route.fulfill({ status: 400, contentType: 'application/json', body: '{"message":"Failed to authenticate."}' })
        )
      }

      await page.goto(url(path), { waitUntil: 'domcontentloaded', referer })

      // Matomo only loads after the first interaction
      await page.waitForLoadState('networkidle')
      await page.mouse.click(5, 5)

      await expect
        .poll(() => page.evaluate(() => (window as MatomoWindow)._paq?.some((item) => item[0] === 'trackPageView')), {
          timeout: 10000
        })
        .toBe(true)

      const queue = await page.evaluate(() => JSON.stringify((window as MatomoWindow)._paq))
      const customUrls = await page.evaluate(() =>
        (window as MatomoWindow)._paq!.filter((item) => item[0] === 'setCustomUrl').map((item) => item[1])
      )

      const referrerUrls = await page.evaluate(() =>
        (window as MatomoWindow)._paq!.filter((item) => item[0] === 'setReferrerUrl').map((item) => item[1])
      )

      return { page, queue, customUrls, referrerUrls }
    }

    it('removes ?license= from the address bar once sign-in consumes it, before Matomo sees it', async () => {
      const { page, queue, customUrls } = await openAndTrack('/premium/sign-in?license=secret-license-key', true)

      await expect.poll(() => page.url(), { timeout: 10000 }).not.toContain('secret-license-key')
      expect(customUrls).toEqual(['/premium/sign-in'])
      expect(queue).not.toContain('secret-license-key')
    }, 30000)

    it('strips credential query params from the URL sent to Matomo on any page', async () => {
      const { queue, customUrls } = await openAndTrack(
        '/posts/safebooru.org?license=secret-license-key&tags=cat',
        false
      )

      expect(customUrls).toEqual(['/posts/safebooru.org?tags=cat'])
      expect(queue).not.toContain('secret-license-key')
    }, 30000)

    it('strips credential query params from the referrer sent to Matomo', async () => {
      const { queue, referrerUrls } = await openAndTrack(
        '/posts/safebooru.org',
        false,
        url('/premium/sign-in?license=secret-license-key&ref=mail')
      )

      expect(referrerUrls).toEqual([url('/premium/sign-in?ref=mail')])
      expect(queue).not.toContain('secret-license-key')
    }, 30000)
  })

  it('uses cloud saved-post state without writing Premium saved summaries to localStorage', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [firstSavedPostRecord]
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/posts/safebooru.org'), { waitUntil: 'domcontentloaded' })

    await page
      .locator('button[aria-label="Save post"], button[aria-label="Unsave post"]')
      .first()
      .waitFor({ state: 'visible', timeout: 10000 })

    await expect
      .poll(
        async () => ({
          saveButtonLabels: await page
            .locator('button[aria-label="Save post"], button[aria-label="Unsave post"]')
            .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
        }),
        { timeout: 10000 }
      )
      .toEqual(
        expect.objectContaining({
          saveButtonLabels: expect.arrayContaining(['Unsave post'])
        })
      )

    const premiumLocalStorageKeys = await page.evaluate(() =>
      Object.keys(window.localStorage).filter(
        (key) =>
          key.startsWith('pocketbase-savedPostList') ||
          key === 'user-tagCollections' ||
          key === 'user-booruList-2' ||
          key === 'user-customBlocklist'
      )
    )

    expect(premiumLocalStorageKeys).toEqual([])
  }, 20000)

  it('keeps saved-post actions disabled until cloud saved state loads', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [firstSavedPostRecord],
      delaySavedPostSummariesMs: 1500
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/posts/safebooru.org'), { waitUntil: 'domcontentloaded' })

    const firstPost = page.getByTestId(`safebooru.org-${firstMockPost.id}`).first()
    const firstSaveButton = firstPost
      .locator(
        'button[aria-label="Save post"]:not([tabindex="-1"]), button[aria-label="Unsave post"]:not([tabindex="-1"])'
      )
      .first()

    await firstPost.waitFor({ state: 'visible', timeout: 10000 })
    await firstSaveButton.waitFor({ state: 'visible', timeout: 10000 })
    expect(await firstSaveButton.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(true)

    await firstSaveButton.evaluate((button) => (button as HTMLButtonElement).click())
    await expect.poll(() => firstSaveButton.getAttribute('aria-label'), { timeout: 10000 }).toBe('Unsave post')

    expect(pocketBase.requests.filter((request) => request === 'POST /api/collections/posts/records')).toEqual([])
  }, 20000)

  it('disables saved-post actions while the cloud write is pending', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      delaySavedPostMutationMs: 500
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/posts/safebooru.org'), { waitUntil: 'domcontentloaded' })

    const firstPost = page.getByTestId(`safebooru.org-${firstMockPost.id}`).first()
    const firstSaveButton = firstPost
      .locator(
        'button[aria-label="Save post"]:not([tabindex="-1"]), button[aria-label="Unsave post"]:not([tabindex="-1"])'
      )
      .first()

    await firstPost.waitFor({ state: 'visible', timeout: 10000 })
    await firstSaveButton.waitFor({ state: 'visible', timeout: 10000 })
    await expect.poll(() => firstSaveButton.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(false)

    await firstSaveButton.click()
    await expect.poll(() => firstSaveButton.evaluate((button) => (button as HTMLButtonElement).disabled)).toBe(true)
    await expect.poll(() => firstSaveButton.getAttribute('aria-label'), { timeout: 10000 }).toBe('Unsave post')

    expect(pocketBase.requests.filter((request) => request === 'POST /api/collections/posts/records')).toHaveLength(1)
  }, 20000)

  it('loads all saved posts from the hardcoded saved-posts domain without domain discovery', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [firstSavedPostRecord]
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/r34.app'), { waitUntil: 'domcontentloaded' })

    await page.locator('figure').first().waitFor({ state: 'visible', timeout: 10000 })

    expect(pocketBase.requests.some((request) => request.includes('distinct_original_domain_from_posts'))).toBe(false)
  }, 20000)

  it('filters saved posts with the active custom blocklist', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [firstSavedPostRecord],
      blockListRecords: [{ id: 'blocklist', user_id: 'test-user', tags: ['1girl'] }]
    })

    await page.addInitScript(() => {
      window.localStorage.setItem('user-selectedList', 'custom')
    })
    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/r34.app'), { waitUntil: 'domcontentloaded' })

    await page.getByRole('heading', { name: /no results/i }).waitFor({ state: 'visible', timeout: 10000 })

    expect(await page.locator('figure').count()).toBe(0)
  }, 20000)

  it('filters saved posts without a media type before rendering post media', async () => {
    const page = await createTrackedPage()
    const pageErrors: string[] = []
    const savedPostRecordWithoutMediaType = {
      ...firstSavedPostRecord,
      media_type: undefined
    }
    const savedPostRecordWithUnknownMediaType = {
      ...firstSavedPostRecord,
      id: `${firstSavedPostRecord.id}-unknown`,
      original_id: firstSavedPostRecord.original_id + 1,
      media_type: 'unknown' as const
    }
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [
        firstSavedPostSummary,
        {
          ...firstSavedPostSummary,
          id: savedPostRecordWithUnknownMediaType.id!,
          original_id: savedPostRecordWithUnknownMediaType.original_id
        }
      ],
      savedPostRecords: [savedPostRecordWithoutMediaType, savedPostRecordWithUnknownMediaType]
    })

    page.on('pageerror', (error) => {
      pageErrors.push(error.message)
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/r34.app'), { waitUntil: 'domcontentloaded' })

    await page.getByRole('heading', { name: /no results/i }).waitFor({ state: 'visible', timeout: 10000 })

    expect(await page.locator('figure').count()).toBe(0)
    expect(pageErrors.filter((message) => message.includes('Unknown media type'))).toEqual([])
  }, 20000)

  it('redirects old saved-post domain URLs to the all-posts domain while preserving filters', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [firstSavedPostRecord]
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/safebooru.org?filter%5Bsort%5D=-score'), {
      waitUntil: 'domcontentloaded'
    })

    await page.waitForURL(
      (currentUrl) =>
        currentUrl.pathname === '/premium/saved-posts/r34.app' &&
        currentUrl.searchParams.get('filter[sort]') === '-score',
      { timeout: 10000 }
    )
    await page.locator('figure').first().waitFor({ state: 'visible', timeout: 10000 })

    expect(pocketBase.requests.some((request) => request.includes('distinct_original_domain_from_posts'))).toBe(false)
  }, 20000)

  it('sends the selected tags as cloud filters', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostSummaries: [firstSavedPostSummary],
      savedPostRecords: [
        {
          ...firstSavedPostRecord,
          tags: [
            { name: 'solo', type: 'general' },
            { name: '1girl', type: 'general' }
          ]
        }
      ]
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/r34.app?tags=solo%7C-yaoi'), { waitUntil: 'domcontentloaded' })

    await page.locator('figure').first().waitFor({ state: 'visible', timeout: 10000 })

    await expect
      .poll(
        () =>
          pocketBase.requests
            .map((request) => decodeURIComponent(request))
            .some((request) =>
              request.includes(
                String.raw`filter=(tags_general ?~ "\"solo\"" || tags_character ?~ "\"solo\"" || tags_artist ?~ "\"solo\"" || tags_copyright ?~ "\"solo\"" || tags_meta ?~ "\"solo\"") && ((tags_general !~ "\"yaoi\"" || tags_general = null) && (tags_character !~ "\"yaoi\"" || tags_character = null) && (tags_artist !~ "\"yaoi\"" || tags_artist = null) && (tags_copyright !~ "\"yaoi\"" || tags_copyright = null) && (tags_meta !~ "\"yaoi\"" || tags_meta = null))`
              )
            ),
        { timeout: 10000 }
      )
      .toBe(true)
  }, 20000)

  it('searches the live Booru from a saved post tag', async () => {
    const page = await createTrackedPage()
    const pocketBase = createPocketBaseMockState({
      savedPostRecords: [
        {
          ...firstSavedPostRecord,
          tags_general: ['solo', '1girl']
        }
      ]
    })

    await mockPocketBase(page, pocketBase)
    await addPocketBaseAuthCookie(page, url('/'))
    await page.goto(url('/premium/saved-posts/r34.app'), { waitUntil: 'domcontentloaded' })

    await page.locator('figure').first().waitFor({ state: 'visible', timeout: 10000 })

    // The tag menu only exists once the post's tag sheet is open
    await page.getByRole('button', { name: 'Tags', exact: true }).first().click()

    const tagButton = page.getByRole('button', { name: 'solo', exact: true }).first()
    await tagButton.waitFor({ state: 'visible', timeout: 10000 })
    await tagButton.click()

    const searchLiveBooru = page.getByRole('menuitem', { name: 'Search live Booru' })
    await searchLiveBooru.waitFor({ state: 'visible', timeout: 5000 })

    const popupPromise = page.waitForEvent('popup')

    await searchLiveBooru.click()

    const popup = await popupPromise
    const popupUrl = new URL(popup.url())

    expect(popupUrl.pathname).toContain('/posts/r34.app')
    expect(popupUrl.searchParams.get('tags')).toBe('solo')

    await popup.close()
  }, 20000)
})

function pocketBaseRecordFromPost(post: (typeof mockPostsPage0.data)[number], domain: string): IPocketbasePost {
  return {
    id: `saved-post-${post.id}`,
    user_id: 'test-user',
    created: '2026-05-31T00:00:00.000Z',
    updated: '2026-05-31T00:00:00.000Z',
    original_id: post.id,
    original_domain: domain,
    high_res_file: post.high_res_file.url ?? '',
    high_res_file_width: post.high_res_file.width ?? undefined,
    high_res_file_height: post.high_res_file.height ?? undefined,
    low_res_file: post.low_res_file.url ?? undefined,
    low_res_file_width: post.low_res_file.width ?? undefined,
    low_res_file_height: post.low_res_file.height ?? undefined,
    preview_file: post.preview_file.url ?? '',
    preview_file_width: post.preview_file.width ?? undefined,
    preview_file_height: post.preview_file.height ?? undefined,
    tags_artist: post.tags.artist,
    tags_character: post.tags.character,
    tags_copyright: post.tags.copyright,
    tags_general: post.tags.general,
    tags_meta: post.tags.meta,
    score: post.score ?? undefined,
    sources: post.sources,
    rating: post.rating ?? undefined,
    media_type: post.media_type ?? undefined
  }
}

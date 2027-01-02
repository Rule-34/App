import { describe, expect, it } from 'vitest'
import { fetch, setup, url } from '@nuxt/test-utils'
import { mockPostsPage0, mockPostsPage1 } from './posts.mock-data'
import {
  collectConsoleProblems,
  defaultSetupConfig,
  pushRoute,
  type TrackedPage,
  useTrackedPageFactory
} from '../helper'
import { addPocketBaseAuthCookie, createPocketBaseMockState, mockPocketBase } from '../pocketbase-mock'
import type { IPocketbasePost } from '../../app/assets/js/pocketbase.dto'
import { booruTypeList } from '../../app/assets/lib/rule-34-shared-resources/src/util/BooruUtils'

type RecordedListAnimation = {
  kind: 'add' | 'remove' | 'other'
  delay: number
  parentTestId: string | null
  itemTestId: string | null
}

const booruType = booruTypeList[0]!.type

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

async function installAnimationRecorder(page: TrackedPage, reducedMotion: 'no-preference' | 'reduce') {
  await page.emulateMedia({ reducedMotion })
  await page.addInitScript(() => {
    const recorded: RecordedListAnimation[] = []
    ;(window as unknown as { __recordedListAnimations: RecordedListAnimation[] }).__recordedListAnimations = recorded

    const originalAnimate = Element.prototype.animate
    Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
      const animation = originalAnimate.apply(this, args)

      if (this.tagName === 'LI' && this.parentElement?.tagName === 'OL') {
        const keyframes = Array.isArray(args[0]) ? args[0] : []
        const firstOpacity = (keyframes[0] as { opacity?: number } | undefined)?.opacity
        const lastOpacity = (keyframes[keyframes.length - 1] as { opacity?: number } | undefined)?.opacity
        const kind =
          firstOpacity === 0 && lastOpacity === 1 ? 'add' : firstOpacity === 1 && lastOpacity === 0 ? 'remove' : 'other'
        const timing = animation.effect?.getTiming()
        recorded.push({
          kind,
          delay: typeof timing?.delay === 'number' ? timing.delay : 0,
          parentTestId: this.parentElement.getAttribute('data-testid'),
          itemTestId: this.getAttribute('data-testid')
        })
      }

      return animation
    }
  })
}

function readRecordedAnimations(page: TrackedPage) {
  return page.evaluate(
    () => (window as unknown as { __recordedListAnimations?: RecordedListAnimation[] }).__recordedListAnimations ?? []
  )
}

function clearRecordedAnimations(page: TrackedPage) {
  return page.evaluate(() => {
    const list = (window as unknown as { __recordedListAnimations?: RecordedListAnimation[] }).__recordedListAnimations
    if (list) list.length = 0
  })
}

describe('Staggered list animations (@formkit/auto-animate 0.11.0)', async () => {
  await setup(defaultSetupConfig)

  const createTrackedPage = useTrackedPageFactory()

  it('keeps @formkit/auto-animate out of the homepage first-load bundle', async () => {
    const html = await (await fetch('/')).text()
    const scriptPaths = Array.from(
      new Set(Array.from(html.matchAll(/(?:src|href)="(\/_nuxt\/[^"]+\.js)"/g), (match) => match[1]!))
    )

    expect(scriptPaths.length).toBeGreaterThan(0)

    const chunks = await Promise.all(scriptPaths.map(async (path) => [path, await (await fetch(path)).text()] as const))

    for (const [path, code] of chunks) {
      expect(code, `${path} must not bundle @formkit/auto-animate`).not.toContain('__aa_ctl')
    }
  }, 30000)

  describe.each(['no-preference', 'reduce'] as const)('with prefers-reduced-motion: %s', (reducedMotion) => {
    it('staggers cloud-synced and reset tag collections by 50ms', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const pocketBase = createPocketBaseMockState({
        tagCollectionRecords: [
          { id: 'c1', user_id: 'test-user', name: 'Cloud One', tags: ['solo'], position: 1 },
          { id: 'c2', user_id: 'test-user', name: 'Cloud Two', tags: ['1girl'], position: 2 },
          { id: 'c3', user_id: 'test-user', name: 'Cloud Three', tags: ['animated'], position: 3 }
        ]
      })

      await installAnimationRecorder(page, reducedMotion)
      await mockPocketBase(page, pocketBase)
      await addPocketBaseAuthCookie(page, url('/'))
      await page.goto(url('/premium/tag-collections'), { waitUntil: 'domcontentloaded' })

      await page.getByText('Cloud Three', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () =>
            (await readRecordedAnimations(page)).filter((entry) => entry.kind === 'add').map((entry) => entry.delay)
          )
          .toEqual([0, 50, 100])
      } else {
        expect(await readRecordedAnimations(page)).toEqual([])
      }

      // Wait for initial cloud-sync animations on the list to finish before triggering reset
      await page.waitForFunction(
        () => (document.querySelector('ol')?.getAnimations({ subtree: true }).length ?? 0) === 0
      )

      // Reset to defaults cascades the 3 default collections in as well
      await clearRecordedAnimations(page)
      page.once('dialog', (dialog) => dialog.accept())
      await page.getByRole('button', { name: /reset to default/i }).click()
      await page.getByText('Long videos with sound', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () =>
            (await readRecordedAnimations(page)).filter((entry) => entry.kind === 'add').map((entry) => entry.delay)
          )
          .toEqual([0, 50, 100])
      } else {
        expect(await readRecordedAnimations(page)).toEqual([])
      }

      expect(problems).toEqual([])
    }, 30000)

    it('staggers cloud-synced additional boorus by 50ms', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const pocketBase = createPocketBaseMockState({
        booruRecords: [
          { id: 'b1', user_id: 'test-user', domain: 'one.example', type: booruType, config: null, position: 1 },
          { id: 'b2', user_id: 'test-user', domain: 'two.example', type: booruType, config: null, position: 2 },
          { id: 'b3', user_id: 'test-user', domain: 'three.example', type: booruType, config: null, position: 3 }
        ]
      })

      await installAnimationRecorder(page, reducedMotion)
      await mockPocketBase(page, pocketBase)
      await addPocketBaseAuthCookie(page, url('/'))
      await page.goto(url('/premium/additional-boorus'), { waitUntil: 'domcontentloaded' })

      await page.getByText('three.example', { exact: true }).waitFor({ state: 'visible', timeout: 10000 })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () => (await readRecordedAnimations(page)).map((entry) => entry.delay))
          .toEqual([0, 50, 100])
      } else {
        expect(await readRecordedAnimations(page)).toEqual([])
      }

      expect(problems).toEqual([])
    }, 30000)

    it('staggers selected tags in SearchMenu by 35ms when applying a tag collection', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const pocketBase = createPocketBaseMockState({
        tagCollectionRecords: [
          {
            id: 'c1',
            user_id: 'test-user',
            name: 'Triple Pack',
            tags: ['solo', '1girl', 'hair_bun'],
            position: 1
          }
        ]
      })

      await installAnimationRecorder(page, reducedMotion)
      await mockPocketBase(page, pocketBase)
      await addPocketBaseAuthCookie(page, url('/'))
      await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
      await page.getByTestId(`safebooru.org-${mockPostsPage0.data[0]!.id}`).first().waitFor({ state: 'visible' })

      await page.getByRole('button', { name: /search posts/i }).click()
      await page.getByRole('button', { name: /collections/i }).click()
      await clearRecordedAnimations(page)
      await page.getByRole('button', { name: /triple pack/i }).click()

      await page.getByRole('button', { name: 'hair_bun', exact: true }).waitFor({ state: 'visible', timeout: 10000 })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () =>
            (await readRecordedAnimations(page))
              .filter((entry) => entry.parentTestId !== 'posts-list')
              .map((entry) => entry.delay)
          )
          .toEqual([0, 35, 70])
      } else {
        expect((await readRecordedAnimations(page)).filter((entry) => entry.parentTestId !== 'posts-list')).toEqual([])
      }

      expect(problems).toEqual([])
    }, 30000)

    it('staggers newly added posts by 55ms without delaying SSR cold loads', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)

      await page.setViewportSize({ width: 1280, height: 1800 })
      await installAnimationRecorder(page, reducedMotion)
      await page.goto(url('/posts/safebooru.org'), { waitUntil: 'networkidle' })
      await page.getByTestId(`safebooru.org-${mockPostsPage0.data[0]!.id}`).first().waitFor({ state: 'visible' })

      // SSR-rendered posts (initial 6 rows, including LCP post 0) must never animate on cold load
      const ssrPostTestIds = new Set(mockPostsPage0.data.slice(0, 6).map((post) => `safebooru.org-${post.id}`))
      const coldLoadSsrAnimations = (await readRecordedAnimations(page)).filter(
        (entry) => entry.itemTestId && ssrPostTestIds.has(entry.itemTestId)
      )
      expect(coldLoadSsrAnimations).toEqual([])

      // Client navigation swaps to a new post batch inside the already-mounted virtualized <ol>
      await clearRecordedAnimations(page)
      await pushRoute(page, '/posts/safebooru.org?tags=1girl')
      await page.getByTestId(`safebooru.org-${mockPostsPage1.data[0]!.id}`).first().waitFor({ state: 'visible' })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () =>
            (await readRecordedAnimations(page))
              .filter((entry) => entry.kind === 'add' && entry.parentTestId === 'posts-list')
              .map((entry) => entry.delay)
          )
          .toEqual(expect.arrayContaining([0, 55]))

        const delays = (await readRecordedAnimations(page))
          .filter((entry) => entry.kind === 'add' && entry.parentTestId === 'posts-list')
          .map((entry) => entry.delay)

        expect(delays.length).toBeGreaterThanOrEqual(2)
        expect(delays).toEqual(delays.map((_, index) => index * 55))
      } else {
        expect(await readRecordedAnimations(page)).toEqual([])
      }

      expect(problems).toEqual([])
    }, 45000)

    it('staggers saved posts by 55ms on initial load', async () => {
      const page = await createTrackedPage()
      const problems = collectConsoleProblems(page)
      const savedPostRecords = mockPostsPage0.data
        .slice(0, 3)
        .map((post) => pocketBaseRecordFromPost(post, 'safebooru.org'))
      const savedPostSummaries = savedPostRecords.map((record) => ({
        id: record.id!,
        original_id: record.original_id,
        original_domain: record.original_domain
      }))
      const pocketBase = createPocketBaseMockState({
        savedPostSummaries,
        savedPostRecords
      })

      await page.setViewportSize({ width: 1280, height: 1800 })
      await installAnimationRecorder(page, reducedMotion)
      await mockPocketBase(page, pocketBase)
      await addPocketBaseAuthCookie(page, url('/'))
      await page.goto(url('/premium/saved-posts/r34.app'), { waitUntil: 'domcontentloaded' })

      await page.locator('figure').first().waitFor({ state: 'visible', timeout: 10000 })

      if (reducedMotion === 'no-preference') {
        await expect
          .poll(async () =>
            (await readRecordedAnimations(page))
              .filter((entry) => entry.parentTestId === 'saved-posts-list')
              .map((entry) => entry.delay)
          )
          .toEqual(expect.arrayContaining([0, 55]))

        const delays = (await readRecordedAnimations(page))
          .filter((entry) => entry.parentTestId === 'saved-posts-list')
          .map((entry) => entry.delay)

        expect(delays.length).toBeGreaterThanOrEqual(2)
        expect(delays).toEqual(delays.map((_, index) => index * 55))
      } else {
        expect(await readRecordedAnimations(page)).toEqual([])
      }

      expect(problems).toEqual([])
    }, 45000)
  })
})

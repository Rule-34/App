import { describe, expect, it } from 'vitest'
import type { IPostTags } from '../../app/assets/js/post.dto'
import { buildTagLandingAiChatUrl, isNamedTag } from '../../app/assets/js/tag-landing-ai'

function postWithTags(tags: Partial<IPostTags>) {
  return {
    tags: {
      artist: [],
      character: [],
      copyright: [],
      general: [],
      meta: [],
      ...tags
    }
  }
}

describe('tag landing AI chat helpers', () => {
  describe('isNamedTag', () => {
    it('matches a character tag across loaded posts case-insensitively', () => {
      const posts = [
        postWithTags({ general: ['1girl', 'blue_hair'] }),
        postWithTags({ character: ['hatsune_miku'], copyright: ['vocaloid'] })
      ]

      expect(isNamedTag('hatsune_miku', posts)).toBe(true)
      expect(isNamedTag('Hatsune_Miku', posts)).toBe(true)
    })

    it('matches a copyright/series tag across loaded posts', () => {
      const posts = [postWithTags({ character: ['lynx_(fortnite)'], copyright: ['fortnite'] })]

      expect(isNamedTag('fortnite', posts)).toBe(true)
    })

    it('rejects artist, general, and meta tags even when posts also contain character and copyright tags', () => {
      const posts = [
        postWithTags({
          character: ['hatsune_miku'],
          copyright: ['vocaloid'],
          artist: ['sakimichan'],
          general: ['1girl'],
          meta: ['animated']
        })
      ]

      expect(isNamedTag('sakimichan', posts)).toBe(false)
      expect(isNamedTag('1girl', posts)).toBe(false)
      expect(isNamedTag('animated', posts)).toBe(false)
    })

    it('returns false on flat-tag boorus where character and copyright are empty', () => {
      const flatBooruPosts = [postWithTags({ general: ['hatsune_miku', 'vocaloid', '1girl'] })]

      expect(isNamedTag('hatsune_miku', flatBooruPosts)).toBe(false)
    })

    it('uses exact tag matching rather than substring matching', () => {
      const posts = [postWithTags({ character: ['hatsune_miku'], copyright: ['vocaloid_series'] })]

      expect(isNamedTag('miku', posts)).toBe(false)
      expect(isNamedTag('vocaloid', posts)).toBe(false)
      expect(isNamedTag('', posts)).toBe(false)
      expect(isNamedTag('hatsune_miku', [])).toBe(false)
    })
  })

  describe('buildTagLandingAiChatUrl', () => {
    it('replaces {query} and appends subid=tag_page on CrushOn without breaking existing params', () => {
      const url = buildTagLandingAiChatUrl('https://crushon.ai/search?s={query}&ref=zdnmmzy&mist=1', 'Hatsune Miku')

      expect(url).not.toBeNull()
      const parsed = new URL(url!)
      expect(parsed.origin).toBe('https://crushon.ai')
      expect(parsed.pathname).toBe('/search')
      expect(parsed.searchParams.get('s')).toBe('Hatsune Miku')
      expect(parsed.searchParams.get('ref')).toBe('zdnmmzy')
      expect(parsed.searchParams.get('mist')).toBe('1')
      expect(parsed.searchParams.get('subid')).toBe('tag_page')
    })

    it('replaces {query} and appends subid=tag_page on SpicyChat without breaking existing params', () => {
      const url = buildTagLandingAiChatUrl(
        'https://spicychat.ai/?public_characters_alias%2Fsort%2Fnum_messages_24h%3Adesc[query]={query}&ref=ode2nzn',
        'Hatsune Miku'
      )

      expect(url).not.toBeNull()
      const parsed = new URL(url!)
      expect(parsed.origin).toBe('https://spicychat.ai')
      expect(parsed.searchParams.get('public_characters_alias/sort/num_messages_24h:desc[query]')).toBe('Hatsune Miku')
      expect(parsed.searchParams.get('ref')).toBe('ode2nzn')
      expect(parsed.searchParams.get('subid')).toBe('tag_page')
    })

    it('returns null when template is empty', () => {
      expect(buildTagLandingAiChatUrl('', 'Hatsune Miku')).toBeNull()
    })
  })
})

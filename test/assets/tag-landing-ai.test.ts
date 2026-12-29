import { describe, expect, it } from 'vitest'
import type { IPostTags } from '../../app/assets/js/post.dto'
import {
  buildTagLandingAiChatUrl,
  classifyTagFromPosts,
  getAiChatPartner,
  isAiChatEligibleCategory
} from '../../app/assets/js/tag-landing-ai'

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
  describe('classifyTagFromPosts', () => {
    it('classifies a character tag matched across loaded posts (case-insensitive exact match)', () => {
      const posts = [
        postWithTags({ general: ['1girl', 'blue_hair'] }),
        postWithTags({ character: ['hatsune_miku'], copyright: ['vocaloid'] })
      ]

      expect(classifyTagFromPosts('hatsune_miku', posts)).toBe('character')
      expect(classifyTagFromPosts('Hatsune_Miku', posts)).toBe('character')
      expect(isAiChatEligibleCategory(classifyTagFromPosts('hatsune_miku', posts))).toBe(true)
    })

    it('prefers character over copyright when both contain the tag across loaded posts', () => {
      const posts = [postWithTags({ copyright: ['hatsune_miku'] }), postWithTags({ character: ['hatsune_miku'] })]

      expect(classifyTagFromPosts('hatsune_miku', posts)).toBe('character')
    })

    it('classifies a copyright/series tag when it is not a character tag', () => {
      const posts = [postWithTags({ character: ['lynx_(fortnite)'], copyright: ['fortnite'] })]

      expect(classifyTagFromPosts('fortnite', posts)).toBe('copyright')
      expect(isAiChatEligibleCategory(classifyTagFromPosts('fortnite', posts))).toBe(true)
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

      expect(classifyTagFromPosts('sakimichan', posts)).toBe('artist')
      expect(isAiChatEligibleCategory(classifyTagFromPosts('sakimichan', posts))).toBe(false)

      expect(classifyTagFromPosts('1girl', posts)).toBe('general')
      expect(isAiChatEligibleCategory(classifyTagFromPosts('1girl', posts))).toBe(false)

      expect(classifyTagFromPosts('animated', posts)).toBe('meta')
      expect(isAiChatEligibleCategory(classifyTagFromPosts('animated', posts))).toBe(false)
    })

    it('never guesses a character on flat-tag boorus where character and copyright are empty', () => {
      const flatBooruPosts = [
        postWithTags({
          general: ['hatsune_miku', 'vocaloid', '1girl']
        })
      ]

      const category = classifyTagFromPosts('hatsune_miku', flatBooruPosts)
      expect(category).toBe('general')
      expect(isAiChatEligibleCategory(category)).toBe(false)
    })

    it('uses exact tag matching rather than substring matching', () => {
      const posts = [postWithTags({ character: ['hatsune_miku'], copyright: ['vocaloid_series'] })]

      expect(classifyTagFromPosts('miku', posts)).toBeNull()
      expect(classifyTagFromPosts('vocaloid', posts)).toBeNull()
      expect(classifyTagFromPosts('', posts)).toBeNull()
      expect(classifyTagFromPosts('   ', posts)).toBeNull()
      expect(classifyTagFromPosts('hatsune_miku', [])).toBeNull()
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

    it('returns null when template or query is empty', () => {
      expect(buildTagLandingAiChatUrl('', 'Hatsune Miku')).toBeNull()
      expect(buildTagLandingAiChatUrl('https://crushon.ai/search?s={query}', '   ')).toBeNull()
    })
  })

  describe('getAiChatPartner', () => {
    it('extracts the lowercase partner slug from affiliate URLs', () => {
      expect(getAiChatPartner('https://crushon.ai/search?s=Miku&subid=tag_page')).toBe('crushon')
      expect(getAiChatPartner('https://spicychat.ai/?ref=ode2nzn&subid=tag_page')).toBe('spicychat')
      expect(getAiChatPartner('https://www.example.com/search')).toBe('example')
      expect(getAiChatPartner('not-a-url')).toBe('unknown')
    })
  })
})

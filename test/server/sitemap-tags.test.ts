import { describe, expect, it } from 'vitest'
import { decodeHtmlEntities, normalizeSitemapTags } from '../../server/utils/sitemap-tags'

describe('decodeHtmlEntities', () => {
  it('decodes named, decimal, and hex HTML entities from Matomo search labels', () => {
    expect(decodeHtmlEntities('dandy&apos;s_world')).toBe("dandy's_world")
    expect(decodeHtmlEntities('shantae&#39;s_hair')).toBe("shantae's_hair")
    expect(decodeHtmlEntities('tom&#x27;s_hat')).toBe("tom's_hat")
    expect(decodeHtmlEntities('rock_&amp;_roll')).toBe('rock_&_roll')
    expect(decodeHtmlEntities('normal_tag')).toBe('normal_tag')
  })

  it('leaves out-of-range and lone-surrogate numeric entities intact instead of throwing', () => {
    expect(decodeHtmlEntities('&#99999999;')).toBe('&#99999999;')
    expect(decodeHtmlEntities('&#x99999999;')).toBe('&#x99999999;')
    expect(decodeHtmlEntities('&#xD800;')).toBe('&#xD800;')
    expect(decodeHtmlEntities('&#55296;')).toBe('&#55296;')
    expect(decodeHtmlEntities('&#0;')).toBe('&#0;')
  })
})

describe('normalizeSitemapTags', () => {
  it('decodes entities, lowercases, dedupes, and drops hard-blocked and kids-franchise tags', () => {
    const result = normalizeSitemapTags([
      'Naruto',
      'naruto',
      'dandy&apos;s_world',
      'dandy&rsquo;s_world',
      'dandy&amp;#039;s_world',
      'broken_\ud800_tag',
      'shantae&apos;s_hair',
      'Loli',
      'loli',
      'loli*',
      '~loli',
      'loli*girl',
      'solo~loli',
      'Roblox',
      'roblox',
      'veeronica',
      'babyfur',
      'young_sheldon',
      'nekololisama',
      'Aizawa_Shota',
      'hololive',
      '-excluded_tag',
      'multi|tag',
      'rating:safe',
      'Ada_Wong'
    ])

    expect(result).toEqual(['naruto', "shantae's_hair", 'aizawa_shota', 'hololive', 'ada_wong'])
  })
})

import { describe, expect, it } from 'vitest'
import {
  extractPositiveQueryTags,
  hasHardBlockedPostTag,
  isHardBlockedTag,
  isSitemapExcludedFranchiseTag
} from '../../config/hard-blocked-tags'

describe('isHardBlockedTag', () => {
  it.each([
    // Direct and compound token matches
    'loli',
    'Loli',
    'LOLICON',
    'lolicon_hunter',
    'furry_loli',
    'shota',
    'shotacon',
    'shota_with_trap',
    'onii-shota',
    'shota_(fabulous_beasts)',
    'cub',
    'Cub',
    'cub_penetrated',
    'cub_and_adult',
    'adult_on_cub',
    'cub_con',
    'female_cub',
    'naomi_(cub_quest_awful_babysitter)',
    'lion_cub',
    'polar_cub',
    'toddler',
    'underage',
    'preteen',
    'babyfur',
    // Exact tags
    'young_girl',
    'young_boy',
    'child',
    'minor_incest',
    'age_regression',
    'nekololisama',
    // Prefix matches
    'young_sheldon',
    'young_beth_smith',
    'young_princess_ruto',
    'young_teen',
    'young_link',
    'young_zelda',
    // Booru search operators & compound separators
    'loli*',
    '~loli',
    '{loli}',
    'lo*li',
    '~loli|~shota',
    'solo|loli',
    'solo loli',
    'solo~loli',
    '{loli~shota}',
    'loli~shota',
    'loli*shota',
    'loli*girl',
    '*loli*girl*',
    'solo{loli}',
    'aizawa_shota|loli'
  ])('blocks child-safety tag %s', (tag) => {
    expect(isHardBlockedTag(tag)).toBe(true)
  })

  it.each([
    '',
    '   ',
    // Allowlisted false positives
    'aizawa_shota',
    'Aizawa_Shota',
    'aizawa_shota*',
    'shota-kun_(shinjiro)',
    // Look-alikes that should not match token/prefix rules
    'Stray_Kids',
    'Billy_Kid',
    'hololive',
    'hololive*',
    'hololive_english',
    'lolirock',
    'lolip_(jewelpet)',
    'seyoung_na',
    'wonyoung_(ive)',
    'ada_wong',
    'naruto',
    '1girl'
  ])('does not block look-alike or normal tag %s', (tag) => {
    expect(isHardBlockedTag(tag)).toBe(false)
  })
})

describe('hasHardBlockedPostTag', () => {
  const emptyTags = {
    artist: [] as string[],
    character: [] as string[],
    copyright: [] as string[],
    general: [] as string[],
    meta: [] as string[]
  }

  it('detects hard-blocked tags in any tag category', () => {
    expect(hasHardBlockedPostTag({ ...emptyTags, general: ['solo', 'loli'] })).toBe(true)
    expect(hasHardBlockedPostTag({ ...emptyTags, character: ['naomi_(cub_quest_awful_babysitter)'] })).toBe(true)
    expect(hasHardBlockedPostTag({ ...emptyTags, artist: ['nekololisama'] })).toBe(true)
    expect(hasHardBlockedPostTag({ ...emptyTags, copyright: ['young_sheldon'] })).toBe(true)
    expect(hasHardBlockedPostTag({ ...emptyTags, meta: ['age_regression'] })).toBe(true)
  })

  it('returns false when all tags are clean or allowlisted', () => {
    expect(
      hasHardBlockedPostTag({
        artist: ['safe_artist'],
        character: ['aizawa_shota', 'wonyoung_(ive)'],
        copyright: ['hololive'],
        general: ['1girl', 'solo'],
        meta: ['highres']
      })
    ).toBe(false)
  })
})

describe('extractPositiveQueryTags', () => {
  it('extracts positive pipe- or space-separated tags and ignores excluded tags', () => {
    expect(extractPositiveQueryTags('naruto|-loli|1girl')).toEqual(['naruto', '1girl'])
    expect(extractPositiveQueryTags('-cub solo')).toEqual(['solo'])
    expect(extractPositiveQueryTags('cub_penetrated')).toEqual(['cub_penetrated'])
    expect(extractPositiveQueryTags('')).toEqual([])
    expect(extractPositiveQueryTags(null)).toEqual([])
  })
})

describe('isSitemapExcludedFranchiseTag', () => {
  it.each([
    "dandy's_world",
    'dandy\u2019s_world',
    'dandys_world',
    "shelly_(dandy's_world)",
    'roblox',
    'roblox_avatar',
    'forsaken',
    'forsaken_(roblox)',
    'veeronica',
    'c00lkidd',
    'two_time',
    'guest_1337',
    'skibidi_toilet',
    'sprunki',
    'poppy_playtime',
    'poppyplaytime',
    'garten_of_banban',
    'bluey',
    'peppa_pig',
    'paw_patrol',
    'barbie',
    'shimajirou',
    'incredibox',
    'regretevator',
    'brawl_stars',
    'brawlstars',
    'fnaf',
    "five_nights_at_freddy's"
  ])('excludes kids-franchise sitemap tag %s', (tag) => {
    expect(isSitemapExcludedFranchiseTag(tag)).toBe(true)
  })

  it.each(['ada_wong', 'genshin_impact', 'hololive', 'overwatch', '1girl'])('keeps normal tag %s in sitemap', (tag) => {
    expect(isSitemapExcludedFranchiseTag(tag)).toBe(false)
  })
})

export interface PostTagGroups {
  readonly artist: readonly string[]
  readonly character: readonly string[]
  readonly copyright: readonly string[]
  readonly general: readonly string[]
  readonly meta: readonly string[]
}

/**
 * Child-safety hard-blocked tag rules shared across server middleware, SSR landing filters,
 * and sitemap generation.
 */
export const HARD_BLOCKED_TOKENS: ReadonlySet<string> = new Set([
  'loli',
  'lolicon',
  'shota',
  'shotacon',
  'cub',
  'toddler',
  'underage',
  'preteen',
  'babyfur'
])

export const HARD_BLOCKED_EXACT_TAGS: ReadonlySet<string> = new Set([
  'young_girl',
  'young_boy',
  'child',
  'minor_incest',
  'age_regression',
  'nekololisama'
])

export const HARD_BLOCKED_PREFIXES: readonly string[] = ['young_']

export const HARD_BLOCKED_ALLOWLIST: ReadonlySet<string> = new Set(['aizawa_shota', 'shota-kun_(shinjiro)'])

const TAG_TOKEN_SPLIT_RE = /[_\-()]+/
const QUERY_TAG_SPLIT_RE = /[\s|]+/
const OPERATOR_SPLIT_RE = /[\s|~*{}]+/
const BOORU_OPERATOR_RE = /[~*{}]+/g

function normalizeSingleTag(tag: string): string {
  return tag.trim().replace(BOORU_OPERATOR_RE, '').toLowerCase()
}

function isSingleHardBlockedTag(tag: string): boolean {
  const normalized = normalizeSingleTag(tag)

  if (!normalized || HARD_BLOCKED_ALLOWLIST.has(normalized)) {
    return false
  }

  if (HARD_BLOCKED_EXACT_TAGS.has(normalized)) {
    return true
  }

  if (HARD_BLOCKED_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return true
  }

  return normalized.split(TAG_TOKEN_SPLIT_RE).some((token) => HARD_BLOCKED_TOKENS.has(token))
}

export function isHardBlockedTag(tag: string): boolean {
  const trimmed = tag.trim()

  if (!trimmed) {
    return false
  }

  // Check both operator-stripped parts (catches `lo*li`) and operator-split parts (catches `solo~loli`, `loli*girl`).
  return (
    trimmed.split(QUERY_TAG_SPLIT_RE).some((part) => isSingleHardBlockedTag(part)) ||
    trimmed.split(OPERATOR_SPLIT_RE).some((part) => isSingleHardBlockedTag(part))
  )
}

export function hasHardBlockedPostTag(tags: PostTagGroups): boolean {
  return (
    tags.meta.some(isHardBlockedTag) ||
    tags.general.some(isHardBlockedTag) ||
    tags.artist.some(isHardBlockedTag) ||
    tags.character.some(isHardBlockedTag) ||
    tags.copyright.some(isHardBlockedTag)
  )
}

/**
 * Extracts positive tags from a `?tags=` query value, ignoring excluded (`-tag`) entries.
 */
export function extractPositiveQueryTags(tagsParam: string | null | undefined): string[] {
  if (!tagsParam) {
    return []
  }

  return tagsParam
    .split(QUERY_TAG_SPLIT_RE)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0 && !tag.startsWith('-'))
}

/**
 * Sitemap-only exclusion list for child-targeted franchises (kept separate from `isHardBlockedTag`
 * so sitemap hygiene does not noindex franchise pages without an explicit product decision).
 */
const SITEMAP_EXCLUDED_FRANCHISE_EXACT: ReadonlySet<string> = new Set([
  'peppa',
  'veeronica',
  'c00lkidd',
  'two_time',
  'party_two_time',
  'betrayed_1x1x1x1',
  '1x1x1x1',
  'guest_1337'
])

const SITEMAP_EXCLUDED_FRANCHISE_TOKENS: ReadonlySet<string> = new Set([
  'roblox',
  'forsaken',
  'skibidi',
  'sprunki',
  'fnaf',
  'bluey',
  'barbie',
  'shimajirou',
  'incredibox',
  'regretevator'
])

const SITEMAP_EXCLUDED_FRANCHISE_SUBSTRINGS: readonly string[] = [
  "dandy's_world",
  'dandys_world',
  'brawl_stars',
  'brawlstars',
  'poppy_playtime',
  'poppyplaytime',
  'five_nights_at_freddy',
  'paw_patrol',
  'peppa_pig',
  'garten_of_banban'
]

export function isSitemapExcludedFranchiseTag(tag: string): boolean {
  const normalized = normalizeSingleTag(tag).replace(/[\u2018\u2019]/g, "'")

  if (!normalized) {
    return false
  }

  if (SITEMAP_EXCLUDED_FRANCHISE_EXACT.has(normalized)) {
    return true
  }

  if (SITEMAP_EXCLUDED_FRANCHISE_SUBSTRINGS.some((fragment) => normalized.includes(fragment))) {
    return true
  }

  return normalized.split(TAG_TOKEN_SPLIT_RE).some((token) => SITEMAP_EXCLUDED_FRANCHISE_TOKENS.has(token))
}

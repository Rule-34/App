import { getSinglePositiveTagQueryValue } from '../../app/assets/js/RouterHelper'
import { isHardBlockedTag, isSitemapExcludedFranchiseTag } from '../../config/hard-blocked-tags'

const namedHtmlEntities: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lsquo: "'",
  lt: '<',
  nbsp: ' ',
  quot: '"',
  rsquo: "'"
}

function isSafeUnicodeScalar(codePoint: number): boolean {
  return (
    !Number.isNaN(codePoint) && codePoint > 0 && codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff)
  )
}

function decodeHtmlEntitiesOnce(value: string): string {
  return value.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (match, hex?: string, dec?: string, name?: string) => {
      if (hex) {
        const codePoint = Number.parseInt(hex, 16)
        return isSafeUnicodeScalar(codePoint) ? String.fromCodePoint(codePoint) : match
      }

      if (dec) {
        const codePoint = Number.parseInt(dec, 10)
        return isSafeUnicodeScalar(codePoint) ? String.fromCodePoint(codePoint) : match
      }

      if (name) {
        return namedHtmlEntities[name.toLowerCase()] ?? match
      }

      return match
    }
  )
}

export function decodeHtmlEntities(value: string): string {
  const firstPass = decodeHtmlEntitiesOnce(value)
  return firstPass === value ? firstPass : decodeHtmlEntitiesOnce(firstPass)
}

function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (next < 0xdc00 || next > 0xdfff) {
        return true
      }
      i++
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }

  return false
}

export function normalizeSitemapTags(labels: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalizedTags: string[] = []

  for (const label of labels) {
    if (hasLoneSurrogate(label)) {
      continue
    }

    const decoded = decodeHtmlEntities(label)
    const singleTag = getSinglePositiveTagQueryValue(decoded)

    if (!singleTag) {
      continue
    }

    const lowerTag = singleTag.toLowerCase()

    if (seen.has(lowerTag) || isHardBlockedTag(lowerTag) || isSitemapExcludedFranchiseTag(lowerTag)) {
      continue
    }

    seen.add(lowerTag)
    normalizedTags.push(lowerTag)
  }

  return normalizedTags
}

import { prefixedLocaleCodes } from '~~/config/i18n'

const rule34TagPathRe = new RegExp(`^((?:/(?:${prefixedLocaleCodes.join('|')}))?/posts/rule34\\.xxx/)([^/]+)/?$`)

function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/**
 * Permanent 301 redirect from uppercase rule34.xxx path tags to their lowercase canonical form.
 * rule34.xxx tag queries are case-insensitive, so uppercase path variants duplicate indexable URLs.
 */
export default defineEventHandler(async (event) => {
  const url = getRequestURL(event)
  const match = rule34TagPathRe.exec(url.pathname)

  if (!match) {
    return
  }

  const [, prefix = '', rawTag = ''] = match
  const decodedTag = decodePathSegment(rawTag)

  if (!decodedTag) {
    return
  }

  const lowerTag = decodedTag.toLowerCase()

  if (decodedTag === lowerTag) {
    return
  }

  const targetPath = `${prefix}${encodeURIComponent(lowerTag)}`
  await sendRedirect(event, `${targetPath}${url.search}`, 301)
})

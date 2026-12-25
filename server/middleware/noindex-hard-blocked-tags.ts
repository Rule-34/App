import { extractPositiveQueryTags, isHardBlockedTag } from '~~/config/hard-blocked-tags'
import { prefixedLocaleCodes } from '~~/config/i18n'

const postsPathRe = new RegExp(`^(?:/(?:${prefixedLocaleCodes.join('|')}))?/posts/[^/]+(?:/([^/]+))?/?$`, 'i')

function decodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * Sets `X-Robots-Tag: noindex, nofollow` on any posts landing page or query search
 * requesting a hard-blocked child-safety tag, without depending on client hydration.
 */
export default defineEventHandler((event) => {
  const url = getRequestURL(event)
  const match = postsPathRe.exec(url.pathname)

  if (!match) {
    return
  }

  const pathTag = match[1] ? decodePathSegment(match[1]) : null
  const hasBlockedPathTag = pathTag != null && isHardBlockedTag(pathTag)

  const hasBlockedQueryTag =
    !hasBlockedPathTag &&
    url.searchParams
      .getAll('tags')
      .some((value) => extractPositiveQueryTags(value).some((tag) => isHardBlockedTag(tag)))

  if (hasBlockedPathTag || hasBlockedQueryTag) {
    setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow')
  }
})

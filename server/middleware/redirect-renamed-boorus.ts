import { prefixedLocaleCodes } from '~~/config/i18n'

/**
 * Boorus that were removed or moved to a successor domain that serves their posts.
 * Their indexed URLs keep ranking only if they redirect instead of 404ing.
 */
const renamedBoorus: Record<string, string> = {
  // e6ai.net shut down on 2026-11-13; its moderators relaunched it as floofgens.net
  'e6ai.net': 'floofgens.net',
  // e926.net (the SFW e621 mirror) was removed on 2026-09-26; e621.net is the closest successor
  'e926.net': 'e621.net'
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const renamedBooruPathRe = new RegExp(
  `^((?:/(?:${prefixedLocaleCodes.join('|')}))?/posts/)(${Object.keys(renamedBoorus).map(escapeRegExp).join('|')})(?=/|$)`
)

/**
 * Permanent 301 redirects from a renamed booru to its successor, e.g. /fr/posts/e6ai.net/<tag>?page=2 to
 * /fr/posts/floofgens.net/<tag>?page=2. Preserves locale prefix, path tail and query string.
 */
export default defineEventHandler(async (event) => {
  const url = getRequestURL(event)
  const match = renamedBooruPathRe.exec(url.pathname)

  if (!match) {
    return
  }

  const [matchedPrefix, postsPrefix = '', domain = ''] = match
  const targetPath = postsPrefix + renamedBoorus[domain] + url.pathname.slice(matchedPrefix.length)

  await sendRedirect(event, `${targetPath}${url.search}`, 301)
})

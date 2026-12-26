import { prefixedLocaleCodes } from '~~/config/i18n'

const forgotPasswordPathRe = new RegExp(`^((?:/(?:${prefixedLocaleCodes.join('|')}))?)/premium/forgot-password/?$`)

/**
 * Permanent 301 redirects from the removed "Forgot license" page to email sign-in, e.g.
 * /de/premium/forgot-password/ to /de/premium/sign-in. Drops the query string, which may contain an old license key.
 */
export default defineEventHandler(async (event) => {
  const url = getRequestURL(event)
  const match = forgotPasswordPathRe.exec(url.pathname)

  if (!match) {
    return
  }

  const [, localePrefix = ''] = match

  await sendRedirect(event, `${localePrefix}/premium/sign-in`, 301)
})

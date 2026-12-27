import { getSingleRouteParam } from '~/assets/js/RouterHelper'
import { isUnindexedTranslation } from '~~/config/i18n'

/**
 * `@nuxtjs/i18n` names every translation as an alternate. Its per-page opt-out (`useSetI18nParams`) would also disable
 * the language switch, so the tags are dropped from the resolved head instead.
 */
export default defineNuxtPlugin(() => {
  const router = useRouter()

  const head = injectHead()

  // The head manager only removes tags it has rendered, so server-rendered ones would outlive a move made before
  // hydration ends. Its first render replaces them all. This hook runs after Nuxt's, which pauses rendering until then.
  if (import.meta.client) {
    const unhook = head.hooks?.hook('dom:beforeRender', ({ shouldRender }) => {
      if (!shouldRender) return
      unhook?.()

      const serverTags = 'meta[name="robots"], link[hreflang], meta[property="og:locale:alternate"]'
      for (const tag of document.head.querySelectorAll(serverTags)) tag.remove()
    })
  }

  head.hooks?.hook('tags:resolve', (context) => {
    const { path, params } = router.currentRoute.value
    const postsPath = path.match(/^(?:\/([^/]+))?\/posts\//i)
    if (!postsPath) return

    // The path stays percent-encoded, so the site comes from the decoded parameter
    const site = getSingleRouteParam(params.domain)
    // Only non-default languages have a path prefix
    const locale = postsPath[1] ?? ''

    const isAffectedPage = isUnindexedTranslation(site, locale)

    context.tags = context.tags.filter(({ props }) => {
      const language = props.property === 'og:locale:alternate' ? props.content : props.hreflang
      if (!language) return true

      // `ko`, `ko-KR` and `ko_KR` all start with the locale code
      return !isAffectedPage && !isUnindexedTranslation(site, language.split(/[-_]/)[0]!)
    })
  })
})

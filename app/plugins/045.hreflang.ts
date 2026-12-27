import { isUnindexedTranslation } from '~~/config/i18n'

/**
 * `@nuxtjs/i18n` names every translation as an alternate. Its per-page opt-out (`useSetI18nParams`) would also disable
 * the language switch, so the tags are dropped from the resolved head instead.
 */
export default defineNuxtPlugin(() => {
  const router = useRouter()

  injectHead().hooks?.hook('tags:resolve', (context) => {
    // Only non-default languages have a path prefix
    const [, locale = '', site] = router.currentRoute.value.path.match(/^(?:\/([^/]+))?\/posts\/([^/]+)/) ?? []
    if (!site) return

    const isAffectedPage = isUnindexedTranslation(site, locale)

    context.tags = context.tags.filter(({ props }) => {
      const language = props.property === 'og:locale:alternate' ? props.content : props.hreflang
      if (!language) return true

      // `ko`, `ko-KR` and `ko_KR` all start with the locale code
      return !isAffectedPage && !isUnindexedTranslation(site, language.split(/[-_]/)[0]!)
    })
  })
})

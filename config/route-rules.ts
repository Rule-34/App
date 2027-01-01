// Plain data with no imports: nuxt.config and scripts/test-live.mjs (plain Node) both read it
const cacheHeaders = {
  'Cache-Control': 'public, max-age=300, s-maxage=300, stale-while-revalidate=300, stale-if-error=0'
}

export const pageRouteRules = {
  // Not prerendered because it needs to redirect old URLs
  '/': { headers: cacheHeaders },

  // @see https://github.com/Baroshem/nuxt-security/issues/364
  // No COEP on pages that render posts: the sandbox button frames the booru's file, which sends no COEP/CORP opt-in
  '/posts/**': {
    security: { xssValidator: false as const, headers: { crossOriginEmbedderPolicy: false as const } },
    headers: cacheHeaders
  },
  // Static pages (prerendered)
  '/other-sites': { prerender: true, headers: cacheHeaders },
  '/legal': { prerender: true, headers: cacheHeaders },
  '/privacy-policy': { prerender: true, headers: cacheHeaders },
  '/terms-of-service': { prerender: true, headers: cacheHeaders },
  '/cookie-policy': { prerender: true, headers: cacheHeaders },
  '/dmca': { prerender: true, headers: cacheHeaders },

  '/settings': { ssr: false, headers: cacheHeaders },

  '/premium': { prerender: true, headers: cacheHeaders },
  '/premium/sign-in': { prerender: true, headers: cacheHeaders },
  // Removed page. The query string stays: the sign-in page explains old ?license= links and strips the key
  '/premium/forgot-password': { redirect: { to: '/premium/sign-in', statusCode: 301 as const } },

  // Premium dashboard pages (client-side rendered)
  '/premium/dashboard': { ssr: false, headers: cacheHeaders },
  '/premium/saved-posts/**': {
    ssr: false,
    security: { headers: { crossOriginEmbedderPolicy: false as const } },
    headers: cacheHeaders
  },
  '/premium/tag-collections': { ssr: false, headers: cacheHeaders },
  '/premium/additional-boorus': { ssr: false, headers: cacheHeaders },
  '/premium/backup': { ssr: false, headers: cacheHeaders }
}

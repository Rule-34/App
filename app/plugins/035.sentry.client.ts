import { watch } from 'vue'
import { defineNuxtPlugin, useRouter, useRuntimeConfig } from '#imports'
import { useInteractionDetector } from '~/composables/useInteractionDetector'
import { useIdleTask } from '~/composables/useIdleTask'
import { hasSignInCodeInUrl } from '~/assets/js/sign-in-code'

/**
 * NOTE: This plugin intentionally mirrors the `@sentry/nuxt/module` client runtime plugin behavior,
 * but defers loading any Sentry code until the user interacts.
 *
 * Upstream reference (Sentry v10.58.0):
 * - `node_modules/@sentry/nuxt/build/module/runtime/plugins/sentry.client.js`
 *   - hooks: `app:error` (with 3xx/4xx Nuxt error filtering) and `vue:error`
 *
 * Keep this in sync with upstream behavior when upgrading Sentry.
 */
export default defineNuxtPlugin({
  parallel: true,
  setup(nuxtApp) {
    const config = useRuntimeConfig()
    const dsn = config.public.sentryDsn

    if (!dsn) return

    const router = useRouter()
    const { hasInteracted } = useInteractionDetector()
    const { schedule } = useIdleTask()

    let initPromise: Promise<void> | null = null

    const stop = watch(
      hasInteracted,
      (hasInteracted) => {
        if (hasInteracted) {
          schedule(() => {
            void init()
          })
          stop()
        }
      },
      { flush: 'post', immediate: true }
    )

    async function init() {
      if (initPromise) return initPromise

      initPromise = (async () => {
        try {
          const [Sentry, { isNuxtError }, { reportNuxtError }, { buildSentryClientInitOptions }] = await Promise.all([
            import('@sentry/nuxt'),
            import('nuxt/app'),
            // Risky on purpose: reuse the `@sentry/nuxt/module` internal helper for Nuxt/Vue error reporting.
            // This is a deep import and may break on Sentry upgrades or due to package "exports" restrictions.
            import('../../node_modules/@sentry/nuxt/build/module/runtime/utils.js'),
            import('~~/sentry.client.options')
          ])

          // Replay records the page URL when it starts (its meta events can't be scrubbed afterwards). The sign-in page
          // strips the emailed code from the URL right after load, so start Sentry only once the URL has no code, and no
          // license key (a refused `?license=` link stays in the URL, so Sentry starts after the next navigation).
          // Checked after the imports above: a link can be pasted while they load. No timeout: it could only give up for
          // good, or start Sentry with the code in the URL. Nothing waits for this.
          await whenUrlHasNoSignInCode()

          Sentry.init(
            buildSentryClientInitOptions({
              dsn,
              Sentry
            })
          )

          // A code link pasted into the open tab only changes the fragment. Replay's next full snapshot would record that
          // URL in an event no hook can scrub, so stop recording first (capture: ahead of the router)
          window.addEventListener(
            'popstate',
            () => {
              if (hasSignInCodeInUrl(window.location.href)) {
                void Sentry.getReplay()?.stop()
              }
            },
            { capture: true }
          )

          // NOTE: We intentionally do NOT install `@sentry/vue`'s `vueIntegration` here.
          // With interaction-gated init, the Vue app is already mounted, and `@sentry/vue` will warn:
          // "Misconfigured SDK. Vue app is already mounted. Make sure to call `app.mount()` after `Sentry.init()`."
          // We rely on Nuxt hooks (`app:error` + `vue:error`) + `reportNuxtError` instead.

          // Capture Nuxt-level errors (after init)
          nuxtApp.hook('app:error', (error) => {
            if (isNuxtError(error)) {
              if (typeof error.status === 'number' && error.status >= 300 && error.status < 500) {
                return
              }
            }

            reportNuxtError({ error })
          })

          nuxtApp.hook('vue:error', (error, instance, info) => {
            reportNuxtError({ error, instance, info })
          })
        } catch (error) {
          console.error('Failed to initialize Sentry client', error)
        }
      })()

      return initPromise
    }

    function whenUrlHasNoSignInCode() {
      const hasCode = () => hasSignInCodeInUrl(window.location.href)

      if (!hasCode()) return Promise.resolve()

      return new Promise<void>((resolve) => {
        const removeHook = router.afterEach(() => {
          if (!hasCode()) {
            removeHook()
            resolve()
          }
        })
      })
    }
  }
})

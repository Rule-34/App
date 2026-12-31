const LIFETIME_THRESHOLD_MS = 400 * 24 * 60 * 60 * 1000

export default function () {
  const { $pocketBase } = useNuxtApp()
  const { subscription_expires_at, license, email, billing_source, email_status, created } = usePocketbase()
  const hydrated = useAuthHydrated()

  const hasPremiumAccess = computed(
    //
    () => {
      // TODO: Check why this changes so many times
      if (!$pocketBase.authStore.isValid) {
        return false
      }

      if (!subscription_expires_at.value) {
        return false
      }

      return new Date(subscription_expires_at.value) > new Date()
    }
  )

  return {
    /** Known on the client as soon as the plugin ran: for route middleware and other logic, never for rendering. */
    hasPremiumAccess,

    /** For rendering: false until hydration has finished, so the first client render matches the anonymous SSR HTML. */
    isPremium: computed(() => hydrated.value && hasPremiumAccess.value),

    /** True when the active subscription expires more than 400 days from now (Lifetime is stored as year 2999+). */
    isLifetime: computed(() => {
      if (!hydrated.value || !hasPremiumAccess.value || !subscription_expires_at.value) {
        return false
      }

      return new Date(subscription_expires_at.value).getTime() - Date.now() > LIFETIME_THRESHOLD_MS
    }),

    /** For markup that only free visitors get: added after mount, never in the shared SSR HTML (removing it would unmount un-hydrated nodes). */
    isFree: computed(() => hydrated.value && !hasPremiumAccess.value),

    email: computed(
      //
      () => {
        if (!$pocketBase.authStore.isValid) {
          return null
        }

        return email.value
      }
    ),

    license: computed(
      //
      () => {
        if (!$pocketBase.authStore.isValid) {
          return null
        }

        return license.value
      }
    ),

    billingSource: computed(() => ($pocketBase.authStore.isValid ? billing_source.value : null)),

    emailStatus: computed(() => ($pocketBase.authStore.isValid ? email_status.value : null)),

    created: computed(() => ($pocketBase.authStore.isValid ? created.value : null)),

    subscriptionExpiresAt: computed(() => ($pocketBase.authStore.isValid ? subscription_expires_at.value : null))
  }
}

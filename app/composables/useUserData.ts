const LIFETIME_THRESHOLD_MS = 400 * 24 * 60 * 60 * 1000

export default function () {
  const { isValid, subscription_expires_at, license, email, billing_source, email_status, created } = usePocketbase()
  const hydrated = useAuthHydrated()

  const hasPremiumAccess = computed(() => {
    if (!isValid.value || !subscription_expires_at.value) {
      return false
    }

    return new Date(subscription_expires_at.value) > new Date()
  })

  return {
    /** Known on the client as soon as the plugin ran: for route middleware and other logic, never for rendering. */
    hasPremiumAccess,

    /** For rendering: false until hydration has finished, so the first client render matches the anonymous SSR HTML. */
    isSignedIn: computed(() => hydrated.value && $pocketBase.authStore.isValid),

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

    email: computed(() => (isValid.value ? email.value : null)),

    license: computed(() => (isValid.value ? license.value : null)),

    billingSource: computed(() => (isValid.value ? billing_source.value : null)),

    emailStatus: computed(() => (isValid.value ? email_status.value : null)),

    created: computed(() => (isValid.value ? created.value : null)),

    subscriptionExpiresAt: computed(() => (isValid.value ? subscription_expires_at.value : null))
  }
}

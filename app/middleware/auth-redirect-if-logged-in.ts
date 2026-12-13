export default defineNuxtRouteMiddleware((to) => {
  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()

  // Skip for sign-in links (license key, or the code link from the sign-in email): they sign in as the link's user
  if (to.query.license || to.query.otpId) {
    return
  }

  if ($pocketBase.authStore.isValid) {
    return navigateTo(localePath('/premium/dashboard'))
  }

  // Continue
  return
})

export default defineNuxtRouteMiddleware((to, from) => {
  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()

  // Skip for sign-in links (license key, or the code link from the sign-in email): they sign in as the link's user.
  // `from` too: the sign-in page strips the code from the URL, and that navigation must not leave the page either.
  if (to.query.license || hasSignInCodeLink(to) || hasSignInCodeLink(from)) {
    return
  }

  if ($pocketBase.authStore.isValid) {
    return navigateTo(localePath('/premium/dashboard'))
  }

  // Continue
  return
})

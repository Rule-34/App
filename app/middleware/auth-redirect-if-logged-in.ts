export default defineNuxtRouteMiddleware((to, from) => {
  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()

  // Skip for sign-in links: they sign in as the link's user. `from` too: the sign-in page strips the code from the URL.
  if (to.query.license || readSignInCodeLink(to) || readSignInCodeLink(from)) {
    return
  }

  if ($pocketBase.authStore.isValid) {
    return navigateTo(localePath('/premium/dashboard'))
  }

  // Continue
  return
})

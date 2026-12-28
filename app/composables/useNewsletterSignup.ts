import { StorageSerializers, useLocalStorage } from '@vueuse/core'

export type NewsletterSignup = {
  email: string
  sentAt: number
}

const dayInMs = 24 * 60 * 60 * 1000

/** The last sign-up on this device. The address never leaves it, and is removed after one day. */
export function useNewsletterSignup() {
  const signup = useLocalStorage<NewsletterSignup | null>('newsletter-signup', null, {
    serializer: StorageSerializers.object,
    // The server cannot know it, so the first client render must not either
    initOnMounted: true
  })

  onMounted(() => {
    if (signup.value && Date.now() - signup.value.sentAt >= dayInMs) {
      signup.value = null
    }
  })

  return signup
}

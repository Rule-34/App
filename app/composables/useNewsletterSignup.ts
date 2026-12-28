import { useStorage, type Serializer } from '@vueuse/core'

export type NewsletterSignup = {
  email: string
  sentAt: number
}

const dayInMs = 24 * 60 * 60 * 1000

const signupSerializer: Serializer<NewsletterSignup | null> = {
  read(raw) {
    const value = JSON.parse(raw) as Partial<NewsletterSignup> | null

    return value &&
      typeof value.email === 'string' &&
      value.email.length > 0 &&
      typeof value.sentAt === 'number' &&
      Number.isFinite(value.sentAt)
      ? { email: value.email, sentAt: value.sentAt }
      : null
  },
  write: JSON.stringify
}

function getStorage(kind: 'localStorage') {
  try {
    return import.meta.client ? window[kind] : undefined
  } catch {
    return undefined
  }
}

/** The last sign-up on this device. The address never leaves it, and is removed after one day. */
export function useNewsletterSignup() {
  const storage = getStorage('localStorage')
  const signup = storage
    ? useStorage<NewsletterSignup | null>('newsletter-signup', null, storage, {
        serializer: signupSerializer,
        writeDefaults: false,
        // The server cannot know it, so the first client render must not either
        initOnMounted: true,
        onError: () => {}
      })
    : ref<NewsletterSignup | null>(null)

  onMounted(() => {
    if (signup.value && Date.now() - signup.value.sentAt >= dayInMs) {
      signup.value = null
    }
  })

  return signup
}

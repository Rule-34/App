<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const { t } = useI18n()
  const { toast } = useLazyToast()
  const { completeSignIn } = usePremiumSignIn()

  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')

  /** A `?license=` sign-in ends on the dashboard: an email sign-in started meanwhile would be cut off. */
  const isKeySignInPending = ref(false)

  function goToDashboard() {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  /** `?license=` links in older customer emails still sign in. */
  async function signInWithLicense(license: string) {
    // Authenticate to pocketbase
    try {
      await $pocketBase.collection('users').authWithPassword(license, license)
    } catch (error) {
      isKeySignInPending.value = false

      if (error instanceof ClientResponseError) {
        toast.error(error.message)
        return
      }

      console.error(error)
      toast.error(t('toasts.authFailed'))
      return
    }

    completeSignIn('key')

    goToDashboard()
  }

  function onEmailSignedIn(method: 'otp' | 'link') {
    completeSignIn(method)

    goToDashboard()
  }

  function firstQueryValue(value: unknown) {
    const first = Array.isArray(value) ? value[0] : value

    return typeof first === 'string' ? first : ''
  }

  const route = useRoute()

  /** Takes the code of a sign-in link out of the URL and fills it in. */
  async function consumeSignInLink() {
    const link = readSignInCodeLink(route)

    if (link || hasSignInCodeLink(route)) {
      // Codes never stay in the address bar, history or analytics. The current session stays until the code is
      // accepted: an old or used link must not sign anyone out.
      const query = { ...route.query }
      delete query.otpId
      delete query.otp
      // `auth-redirect-if-logged-in` lets this navigation through, as it comes from a code link.
      // A failed navigation must not stop the sign-in: the link's values are already read
      await router.replace({ query, hash: '' }).catch(console.error)
    }

    if (link) {
      emailSignIn.value?.startFromLink(link.otpId, link.otp)
    }

    return Boolean(link)
  }

  // A link pasted into this tab only changes the fragment: no page load
  watch(
    () => route.hash,
    () => {
      if (readSignInCodeLink(route)) {
        consumeSignInLink()
      }
    }
  )

  // Watched: a prerendered page gets its query only after hydration, before the `onNuxtReady` below runs
  watch(
    () => firstQueryValue(route.query.license),
    (license) => {
      isKeySignInPending.value = Boolean(license)
    },
    { immediate: true }
  )

  onNuxtReady(async () => {
    const license = firstQueryValue(route.query.license)

    if (route.query.authFailed) {
      toast.info(t('toasts.authFailed'))
    }

    if (await consumeSignInLink()) {
      // A code link wins over a license
      isKeySignInPending.value = false
      return
    }

    if (license) {
      if ($pocketBase.authStore.isValid) {
        $pocketBase.authStore.clear()
      }

      signInWithLicense(license)
    }
  })

  useSeoMeta({
    title: computed(() => t('pages.premium.signIn.seoTitle')),
    description: computed(() => t('pages.premium.signIn.seoDescription', { name: project.name }))
  })

  useSchemaOrg([
    defineBreadcrumb({
      itemListElement: [
        { name: t('nav.home'), item: localePath('/') },
        { name: t('pages.premium.landingPage.seoTitle'), item: localePath('/premium') },
        { name: t('pages.premium.signIn.seoTitle'), item: localePath('/premium/sign-in') }
      ]
    })
  ])

  definePageMeta({
    middleware: 'auth-redirect-if-logged-in'
  })
</script>

<template>
  <main class="container mx-auto max-w-3xl flex-1 px-4 py-4 sm:px-6 lg:px-8">
    <!-- -->

    <!-- Sign in -->
    <section class="-mt-12 flex min-h-full flex-1 flex-col justify-center px-6 py-12 lg:px-8">
      <div class="sm:mx-auto sm:w-full sm:max-w-sm">
        <PageHeader class="text-center">
          <template #title>{{ $t('pages.premium.signIn.pageTitle') }}</template>
        </PageHeader>
      </div>

      <div class="mt-24 sm:mx-auto sm:w-full sm:max-w-sm">
        <fieldset :disabled="isKeySignInPending">
          <PremiumEmailCodeSignIn
            ref="emailSignIn"
            @signed-in="onEmailSignedIn"
          />
        </fieldset>

        <p class="mt-10 text-center text-sm">
          {{ $t('pages.premium.signIn.notMember') }}

          {{ ' ' }}

          <NuxtLink
            :href="localePath('/premium')"
            class="leading-6 font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util"
          >
            {{ $t('pages.premium.signIn.subscribeNow') }}
          </NuxtLink>
        </p>
      </div>
    </section>
  </main>
</template>

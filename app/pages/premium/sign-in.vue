<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const { t } = useI18n()
  const { toast } = useLazyToast()

  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')

  function goToDashboard() {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  /** `?license=` links in older customer emails still sign in. */
  async function signInWithLicense(license: string) {
    // Authenticate to pocketbase
    try {
      await $pocketBase.collection('users').authWithPassword(license, license)
    } catch (error) {
      if (error instanceof ClientResponseError) {
        toast.error(error.message)
        return
      }

      console.error(error)
      toast.error(t('toasts.authFailed'))
      return
    }

    goToDashboard()
  }

  /** Takes the code of a sign-in link out of the URL and fills it in. */
  async function consumeSignInLink(route: ReturnType<typeof useRoute>) {
    const link = readSignInCodeLink(route)

    if (!link) {
      return false
    }

    // The code never stays in the address bar or history. The session stays until the code is accepted.
    const { otpId, otp, ...query } = route.query
    await router.replace({ query, hash: '' })

    emailSignIn.value?.startFromLink(link.otpId, link.otp)

    return true
  }

  onNuxtReady(async () => {
    const route = useRoute()
    const license = Array.isArray(route.query.license) ? route.query.license[0] : route.query.license

    if (route.query.authFailed) {
      toast.info(t('toasts.authFailed'))
    }

    if (await consumeSignInLink(route)) {
      return
    }

    if (typeof license === 'string' && license) {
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
        <PremiumEmailCodeSignIn
          ref="emailSignIn"
          @signed-in="goToDashboard"
        />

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

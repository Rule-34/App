<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { getSingleQueryValue } from '~/assets/js/RouterHelper'
  import { project } from '~~/config/project'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const route = useRoute()
  const { t } = useI18n()
  const { toast } = useLazyToast()
  const { completeSignIn } = usePremiumSignInStorage()

  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')
  const isKeySignInPending = ref(false)

  const goToDashboard = () => {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  function onEmailSignedIn(method: 'otp' | 'link') {
    completeSignIn($pocketBase.authStore.record?.email, method)
    goToDashboard()
  }

  async function signInWithLicense(license: string) {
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

    completeSignIn($pocketBase.authStore.record?.email, 'key')
    goToDashboard()
  }

  async function consumeSignInLink() {
    const link = readSignInCodeLink(route)

    if (link || hasSignInCodeLink(route)) {
      const { otpId, otp, ...query } = route.query
      await router.replace({ query, hash: '' }).catch(console.error)
    }

    if (link) emailSignIn.value?.startFromLink(link.otpId, link.otp)

    return Boolean(link)
  }

  watch(
    () => route.hash,
    () => {
      if (hasSignInCodeLink(route)) consumeSignInLink()
    }
  )

  watch(
    () => getSingleQueryValue(route.query.license),
    (license) => {
      isKeySignInPending.value = Boolean(license)
    },
    { immediate: true }
  )

  onNuxtReady(async () => {
    const license = getSingleQueryValue(route.query.license)

    if (route.query.authFailed) toast.info(t('toasts.authFailed'))

    if (await consumeSignInLink()) {
      isKeySignInPending.value = false
      return
    }

    if (license) {
      if ($pocketBase.authStore.isValid) $pocketBase.authStore.clear()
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

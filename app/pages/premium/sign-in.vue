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
  const { rememberEmail } = usePremiumSignInStorage()

  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')
  const isKeySignInPending = ref(false)
  const supportHref = computed(
    () => `mailto:${project.email}?subject=${encodeURIComponent(t('pages.premium.signIn.supportEmailSubject'))}`
  )

  const goToDashboard = () => {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  function onEmailSignedIn() {
    rememberEmail($pocketBase.authStore.record?.email)
    goToDashboard()
  }

  async function signInWithLicense(license: string) {
    isKeySignInPending.value = true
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

    rememberEmail($pocketBase.authStore.record?.email)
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
    () => route.fullPath,
    () => {
      if (hasSignInCodeLink(route)) consumeSignInLink()
    }
  )

  onNuxtReady(async () => {
    const license = getSingleQueryValue(route.query.license)

    if (route.query.authFailed) toast.info(t('toasts.authFailed'))

    if (await consumeSignInLink()) return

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
  <main class="container mx-auto flex flex-1 flex-col px-4 pt-12 pb-8 md:px-6 md:pt-20 lg:px-8 lg:pt-24">
    <section class="mx-auto w-full max-w-sm">
      <PageHeader class="text-center">
        <template #title>{{ $t('pages.premium.signIn.pageTitle') }}</template>
      </PageHeader>

      <div class="mt-8">
        <fieldset :disabled="isKeySignInPending">
          <PremiumEmailCodeSignIn
            ref="emailSignIn"
            @signed-in="onEmailSignedIn"
          />
        </fieldset>

        <p class="mt-6 text-center text-sm text-base-content">
          {{ $t('pages.premium.signIn.notMember') }}

          {{ ' ' }}

          <NuxtLink
            :href="localePath('/premium')"
            class="font-semibold text-primary-400 underline-offset-4 hover:text-primary-300 hover:underline focus-visible:focus-outline-util"
          >
            {{ $t('pages.premium.signIn.subscribeNow') }}
          </NuxtLink>
        </p>

        <p class="mt-2 text-center text-sm">
          <a
            :href="supportHref"
            class="inline-flex min-h-11 items-center rounded-md px-3 font-semibold text-primary-400 underline-offset-4 transition-colors hover:text-primary-300 hover:underline focus-visible:focus-outline-util"
          >
            {{ $t('pages.premium.dashboard.contactSupport') }}
          </a>
        </p>
      </div>
    </section>
  </main>
</template>

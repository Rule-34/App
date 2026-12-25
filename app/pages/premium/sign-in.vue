<script lang="ts" setup>
  import { project } from '~~/config/project'
  import { isLicenseParamName, isSignInSecretName } from '~/assets/js/sign-in-code'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const route = useRoute()
  const { t } = useI18n()
  const { toast } = useLazyToast()
  const { rememberEmail } = usePremiumSignInStorage()

  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')
  const licenseNotice = ref(false)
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

  function hasSecretParams() {
    const hashKeys = new URLSearchParams(route.hash.replace(/^#/, '')).keys()

    return (
      Object.keys(route.query).some((key) => isSignInSecretName(key)) ||
      [...hashKeys].some((key) => isSignInSecretName(key))
    )
  }

  function hasLicenseParam() {
    const hashKeys = new URLSearchParams(route.hash.replace(/^#/, '')).keys()

    return (
      Object.keys(route.query).some((key) => isLicenseParamName(key)) ||
      [...hashKeys].some((key) => isLicenseParamName(key))
    )
  }

  async function consumeSignInLink() {
    const link = readSignInCodeLink(route)

    if (hasLicenseParam()) licenseNotice.value = true

    if (hasSignInCodeLink(route) || hasSecretParams()) {
      const query = Object.fromEntries(Object.entries(route.query).filter(([key]) => !isSignInSecretName(key)))

      await router.replace({ query, hash: '' }).catch(console.error)
    }

    if (link) emailSignIn.value?.startFromLink(link.otpId, link.otp)

    return Boolean(link)
  }

  watch(
    () => route.fullPath,
    () => {
      if (hasSignInCodeLink(route) || hasSecretParams()) consumeSignInLink()
    }
  )

  onNuxtReady(async () => {
    if (route.query.authFailed) toast.info(t('toasts.authFailed'))

    await consumeSignInLink()
  })

  useSeoMeta({
    title: computed(() => t('pages.premium.signIn.seoTitle')),
    description: computed(() => t('pages.premium.signIn.seoDescription', { name: project.name })),
    robots: 'noindex, nofollow'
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
        <p
          v-if="licenseNotice"
          role="status"
          class="mb-4 rounded-lg border border-base-content/15 bg-base-content/5 px-4 py-3 text-sm text-base-content/80"
        >
          {{ $t('pages.premium.signIn.licenseNotice') }}
        </p>

        <PremiumEmailCodeSignIn
          ref="emailSignIn"
          @signed-in="onEmailSignedIn"
        />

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
            class="inline-flex min-h-11 items-center rounded-md px-2 text-sm text-base-content/60 underline-offset-4 transition-colors hover:text-base-content hover:underline focus-visible:focus-outline-util"
          >
            {{ $t('pages.premium.dashboard.contactSupport') }}
          </a>
        </p>
      </div>
    </section>
  </main>
</template>

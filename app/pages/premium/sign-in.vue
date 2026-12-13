<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const { t } = useI18n()
  const { toast } = useLazyToast()
  const { completeSignIn } = usePremiumSignIn()

  /** Email first for everyone (the page is prerendered); the key form is the transition fallback. */
  const mode = ref<'email' | 'key'>('email')
  const isEmailBusy = ref(false)
  /** A key sign-in in flight redirects when it succeeds, so switching to email meanwhile would be cut off. */
  const isKeyBusy = ref(false)
  const emailSignIn = useTemplateRef<{ startFromLink: (otpId: string, otp: string) => void }>('emailSignIn')

  const formData = shallowRef({
    password: ''
  })

  function goToDashboard() {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  async function onSubmit() {
    const password = formData.value.password

    if (!password || isKeyBusy.value) {
      return
    }

    isKeyBusy.value = true

    // Authenticate to pocketbase
    try {
      await $pocketBase.collection('users').authWithPassword(password, password)
    } catch (error) {
      isKeyBusy.value = false

      if (error instanceof ClientResponseError) {
        toast.error(error.message)
        return
      }

      console.error(error)
      toast.error(t('toasts.authFailed'))
      return
    }

    // Stays busy: the page is leaving for the dashboard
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

  onNuxtReady(async () => {
    const route = useRoute()
    const license = firstQueryValue(route.query.license)
    const link = readSignInCodeLink(route)

    if (route.query.authFailed) {
      toast.info(t('toasts.authFailed'))
    }

    if (link || hasSignInCodeLink(route)) {
      // Codes never stay in the address bar, history or analytics. The current session stays until the code is
      // accepted: an old or used link must not sign anyone out.
      const query = { ...route.query }
      delete query.otpId
      delete query.otp
      await router.replace({ query, hash: '' })
    }

    if (link) {
      mode.value = 'email'
      await nextTick()
      emailSignIn.value?.startFromLink(link.otpId, link.otp)
      return
    }

    if (license) {
      if ($pocketBase.authStore.isValid) {
        $pocketBase.authStore.clear()
      }

      mode.value = 'key'
      formData.value.password = license

      onSubmit()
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
          v-if="mode === 'email'"
          ref="emailSignIn"
          show-key-fallback
          @busy="isEmailBusy = $event"
          @signed-in="onEmailSignedIn"
          @use-key="mode = 'key'"
        />

        <form
          v-else
          class="space-y-6"
          @submit.prevent="onSubmit"
        >
          <div>
            <!-- License key-->
            <div class="flex items-center justify-between">
              <label
                class="block text-sm leading-6 font-medium text-base-content-highlight"
                for="license"
              >
                {{ $t('pages.premium.signIn.licenseLabel') }}
              </label>
              <div class="text-sm">
                <NuxtLink
                  :href="localePath('/premium/forgot-password')"
                  class="font-semibold hover:hover-text-util focus-visible:focus-outline-util"
                  rel="noopener"
                >
                  {{ $t('pages.premium.signIn.forgotLicense') }}
                </NuxtLink>
              </div>
            </div>

            <div class="mt-2">
              <!-- Fake username for password autofill -->
              <input
                id="username"
                autocomplete="username"
                name="username"
                style="display: none"
                type="text"
                value="_"
              />

              <input
                id="license"
                v-model.trim="formData.password"
                autocomplete="current-password"
                class="block w-full rounded-md border-0 bg-transparent py-1.5 text-base-content-highlight shadow-xs ring-1 ring-base-0/20 ring-inset focus-visible:focus-outline-util sm:text-sm sm:leading-6"
                name="password"
                required
                type="password"
              />
            </div>
          </div>

          <div>
            <button
              class="flex w-full justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util"
              type="submit"
            >
              {{ $t('pages.premium.signIn.signInButton') }}
            </button>
          </div>
        </form>

        <div class="mt-6 text-center text-sm">
          <button
            :disabled="isEmailBusy || isKeyBusy"
            class="min-h-11 font-semibold hover:hover-text-util focus-visible:focus-outline-util"
            type="button"
            @click="mode = mode === 'email' ? 'key' : 'email'"
          >
            {{
              mode === 'email' ? $t('pages.premium.signIn.useLicenseKey') : $t('pages.premium.signIn.useEmailInstead')
            }}
          </button>
        </div>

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

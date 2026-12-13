<script lang="ts" setup>
  import { CheckCircleIcon, EnvelopeIcon, ExclamationTriangleIcon } from '@heroicons/vue/24/solid'
  import { project } from '~~/config/project'

  const props = defineProps<{
    email: string | null
    emailStatus: string | null
  }>()

  const { $pocketBase } = useNuxtApp()
  const { t } = useI18n()
  const { completeSignIn } = usePremiumSignIn()

  /** Read after mount: localStorage is client-only. */
  const lastMethod = ref<string | null>(null)
  const isVerified = ref(false)
  const isMounted = ref(false)
  const state = ref<'idle' | 'checking' | 'done'>('idle')

  onMounted(() => {
    lastMethod.value = safeLocalStorageGet(premiumLastMethodKey)
    isVerified.value = $pocketBase.authStore.record?.verified === true
    isMounted.value = true
  })

  const isUndeliverable = computed(() => ['suppressed', 'bounced', 'unreachable'].includes(props.emailStatus ?? ''))

  /** Everyone signed in before email codes existed used a key, so an unknown method counts as a key. */
  const usesEmail = computed(() => lastMethod.value === 'otp' || lastMethod.value === 'link')

  /**
   * PocketBase replaces the password (the license key) of an unverified account on its first code sign-in. Never offer
   * the check to those accounts: the key must keep working until keys are retired.
   */
  const canCheck = computed(() => isVerified.value && !usesEmail.value)

  const isVisible = computed(
    () => isMounted.value && Boolean(props.email) && (isUndeliverable.value || canCheck.value || state.value === 'done')
  )

  const supportHref = computed(
    () => `mailto:${project.email}?subject=${encodeURIComponent(t('pages.premium.signIn.supportEmailSubject'))}`
  )

  function onSignedIn() {
    completeSignIn('otp')
    lastMethod.value = 'otp'
    state.value = 'done'
  }
</script>

<template>
  <div
    v-if="isVisible"
    class="mt-4 rounded-md border border-base-0/20 p-4 text-sm text-pretty"
  >
    <!-- Mail can't reach the address: only support can help, before keys go away -->
    <template v-if="isUndeliverable">
      <div class="mb-2 flex items-center gap-2">
        <ExclamationTriangleIcon
          aria-hidden="true"
          class="h-6 w-6 text-yellow-400"
        />
        <h2 class="text-base font-medium">{{ $t('pages.premium.dashboard.emailUndeliverableTitle') }}</h2>
      </div>

      <p>{{ $t('pages.premium.dashboard.emailUndeliverableText', { email }) }}</p>

      <a
        :href="supportHref"
        class="mt-4 flex min-h-11 items-center justify-center rounded-md px-3 py-1.5 text-base ring-1 ring-base-0/20 hover:hover-bg-util hover:hover-text-util focus-visible:focus-outline-util md:inline-flex"
        rel="nofollow noopener noreferrer"
      >
        {{ $t('pages.premium.signIn.contactSupport') }}
      </a>
    </template>

    <template v-else-if="state === 'done'">
      <div
        class="flex items-center gap-2"
        role="status"
      >
        <CheckCircleIcon
          aria-hidden="true"
          class="h-6 w-6 text-primary-400"
        />
        <p class="text-base font-medium">{{ $t('pages.premium.dashboard.emailSignInDone') }}</p>
      </div>
    </template>

    <template v-else>
      <div class="mb-2 flex items-center gap-2">
        <EnvelopeIcon
          aria-hidden="true"
          class="h-6 w-6 text-primary-400"
        />
        <h2 class="text-base font-medium">{{ $t('pages.premium.dashboard.emailSignInTitle') }}</h2>
      </div>

      <p>{{ $t('pages.premium.dashboard.emailSignInText', { email }) }}</p>

      <button
        v-if="state === 'idle'"
        class="mt-4 flex min-h-11 w-full items-center justify-center rounded-md px-3 py-1.5 text-base ring-1 ring-base-0/20 hover:hover-bg-util hover:hover-text-util focus-visible:focus-outline-util md:inline-flex md:w-auto"
        type="button"
        @click="state = 'checking'"
      >
        {{ $t('pages.premium.dashboard.emailSignInCheck') }}
      </button>

      <!-- Loaded on demand: most visits never open it -->
      <LazyPremiumEmailCodeSignIn
        v-else
        :fixed-email="email"
        class="mt-4 max-w-sm"
        @signed-in="onSignedIn"
      />
    </template>
  </div>
</template>

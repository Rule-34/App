<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const { $pocketBase } = useNuxtApp()
  const localePath = useLocalePath()
  const router = useRouter()
  const { t } = useI18n()
  const { toast } = useLazyToast()

  const codeLength = 6
  const resendDelayMs = 60_000
  const otpLifetimeMs = 10 * 60_000
  const domainTypos = new Map([
    ['gmial.com', 'gmail.com'],
    ['gamil.com', 'gmail.com'],
    ['gmail.con', 'gmail.com'],
    ['hotmial.com', 'hotmail.com'],
    ['hotmail.con', 'hotmail.com'],
    ['outlook.con', 'outlook.com'],
    ['yahoo.con', 'yahoo.com']
  ])

  type PendingOtp = { email: string; otpId: string; sentAt: number }

  const step = ref<'email' | 'code'>('email')
  const email = ref('')
  const code = ref('')
  const pending = shallowRef<PendingOtp | null>(null)
  const linkOtpId = ref<string | null>(null)
  const isBusy = ref(false)
  const errorMessage = ref('')
  const needsNewCode = ref(false)
  const now = ref(Date.now())

  const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
  const codeInput = useTemplateRef<HTMLInputElement>('codeInput')

  const normalizeEmail = (value: string) => value.trim().toLowerCase()
  const errorStatus = (error: unknown) => (error instanceof ClientResponseError ? error.status : -1)

  const secondsUntilResend = computed(() =>
    pending.value ? Math.max(0, Math.ceil((pending.value.sentAt + resendDelayMs - now.value) / 1000)) : 0
  )

  const showNoEmailHelp = computed(() => step.value === 'code' && !linkOtpId.value && secondsUntilResend.value === 0)

  const emailSuggestion = computed(() => {
    const clean = normalizeEmail(email.value)
    const at = clean.lastIndexOf('@')
    const fixed = domainTypos.get(clean.slice(at + 1))

    return at > 0 && fixed ? `${clean.slice(0, at + 1)}${fixed}` : null
  })

  const supportHref = computed(
    () => `mailto:${project.email}?subject=${encodeURIComponent(t('pages.premium.signIn.supportEmailSubject'))}`
  )

  const goToDashboard = () => {
    window.location.href = localePath({ path: '/premium/dashboard', query: { initialLogin: 'true' } })
  }

  function readPending(): PendingOtp | null {
    try {
      const value = JSON.parse(sessionStorage.getItem(premiumPendingOtpKey) ?? 'null') as PendingOtp | null

      return value && typeof value.otpId === 'string' && typeof value.email === 'string' ? value : null
    } catch {
      return null
    }
  }

  function writePending(value: PendingOtp | null) {
    if (value) sessionStorage.setItem(premiumPendingOtpKey, JSON.stringify(value))
    else sessionStorage.removeItem(premiumPendingOtpKey)
  }

  let clock: ReturnType<typeof setInterval> | undefined

  onMounted(() => {
    clock = setInterval(() => (now.value = Date.now()), 1000)

    const stored = readPending()
    if (stored && Date.now() - stored.sentAt < otpLifetimeMs) {
      pending.value = stored
      email.value = stored.email
      step.value = 'code'
      return
    }

    email.value = localStorage.getItem(premiumLastEmailKey) ?? ''
  })

  onBeforeUnmount(() => clearInterval(clock))

  async function requestCode() {
    const cleanEmail = normalizeEmail(email.value)
    errorMessage.value = ''

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errorMessage.value = t('pages.premium.signIn.invalidEmail')
      emailInput.value?.focus()
      return
    }

    if (isBusy.value) return
    isBusy.value = true
    code.value = ''

    try {
      const { otpId } = await $pocketBase.collection('users').requestOTP(cleanEmail, { requestKey: null })
      now.value = Date.now()
      pending.value = { email: cleanEmail, otpId, sentAt: now.value }
      writePending(pending.value)
      email.value = cleanEmail
      needsNewCode.value = false
      linkOtpId.value = null
      step.value = 'code'

      await nextTick()
      codeInput.value?.focus()
    } catch (error) {
      const status = errorStatus(error)
      errorMessage.value =
        status === 429
          ? t('pages.premium.signIn.waitBeforeResend')
          : status === 400
            ? t('pages.premium.signIn.invalidEmail')
            : t('pages.premium.signIn.networkError')
    } finally {
      isBusy.value = false
    }
  }

  async function verifyCode() {
    const digits = code.value.replace(/\D/g, '')
    const otpId = linkOtpId.value ?? pending.value?.otpId
    errorMessage.value = ''

    if (digits.length !== codeLength || !otpId) {
      errorMessage.value = t('pages.premium.signIn.wrongCode')
      return
    }

    if (isBusy.value) return
    isBusy.value = true

    try {
      await $pocketBase
        .collection('users')
        .authWithOTP(otpId, digits, { query: { via: linkOtpId.value ? 'link' : 'otp' } })

      const record = $pocketBase.authStore.record
      if (typeof record?.email === 'string') {
        localStorage.setItem(premiumLastEmailKey, normalizeEmail(record.email))
      }

      writePending(null)
      goToDashboard()
    } catch (error) {
      const status = errorStatus(error)
      if (status === 429) {
        errorMessage.value = t('pages.premium.signIn.tooManyTries')
        needsNewCode.value = true
      } else if (status === 400) {
        errorMessage.value = t('pages.premium.signIn.wrongCode')
        needsNewCode.value = Boolean(linkOtpId.value)
      } else {
        errorMessage.value = t('pages.premium.signIn.networkError')
      }

      await nextTick()
      codeInput.value?.focus()
    } finally {
      isBusy.value = false
    }
  }

  function onCodeInput(event: Event) {
    const input = event.target as HTMLInputElement
    const digits = input.value.replace(/\D/g, '').slice(0, codeLength)
    const hasChanged = digits !== code.value

    input.value = digits
    code.value = digits

    if (hasChanged && digits.length === codeLength && !linkOtpId.value) {
      verifyCode()
    }
  }

  async function changeEmail() {
    writePending(null)
    pending.value = null
    linkOtpId.value = null
    code.value = ''
    errorMessage.value = ''
    needsNewCode.value = false
    step.value = 'email'

    await nextTick()
    emailInput.value?.focus()
  }

  async function signInWithLicense(license: string) {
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

  onNuxtReady(async () => {
    const route = useRoute()
    const license = Array.isArray(route.query.license) ? route.query.license[0] : route.query.license

    if (route.query.authFailed) {
      toast.info(t('toasts.authFailed'))
    }

    const link = readSignInCodeLink(route)
    if (link) {
      const { otpId, otp, ...query } = route.query
      await router.replace({ query, hash: '' })

      needsNewCode.value = false
      linkOtpId.value = link.otpId
      code.value = link.otp.replace(/\D/g, '').slice(0, codeLength)
      errorMessage.value = ''
      step.value = 'code'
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
    <section class="-mt-12 flex min-h-full flex-1 flex-col justify-center px-6 py-12 lg:px-8">
      <div class="sm:mx-auto sm:w-full sm:max-w-sm">
        <PageHeader class="text-center">
          <template #title>{{ $t('pages.premium.signIn.pageTitle') }}</template>
        </PageHeader>
      </div>

      <div class="mt-24 sm:mx-auto sm:w-full sm:max-w-sm">
        <form
          v-if="step === 'email'"
          class="space-y-6"
          method="post"
          novalidate
          @submit.prevent="requestCode"
        >
          <div>
            <label
              class="block text-sm leading-6 font-medium text-base-content-highlight"
              for="email"
            >
              {{ $t('pages.premium.signIn.emailLabel') }}
            </label>

            <div class="mt-2">
              <input
                id="email"
                ref="emailInput"
                v-model="email"
                :readonly="isBusy"
                autocapitalize="off"
                autocomplete="email"
                class="block w-full rounded-md border-0 bg-transparent py-1.5 text-base-content-highlight shadow-xs ring-1 ring-base-0/20 ring-inset focus-visible:focus-outline-util sm:text-sm sm:leading-6"
                enterkeyhint="send"
                inputmode="email"
                name="email"
                required
                spellcheck="false"
                type="email"
              />
            </div>

            <p
              v-if="emailSuggestion"
              class="mt-2 text-sm"
            >
              <button
                :disabled="isBusy"
                class="font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util"
                type="button"
                @click="email = emailSuggestion"
              >
                {{ $t('pages.premium.signIn.didYouMean', { email: emailSuggestion }) }}
              </button>
            </p>
          </div>

          <p
            v-if="errorMessage"
            class="text-sm text-red-300"
            role="alert"
          >
            {{ errorMessage }}
          </p>

          <button
            :disabled="isBusy"
            class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util disabled:opacity-60"
            type="submit"
          >
            {{ $t('pages.premium.signIn.sendCode') }}
          </button>
        </form>

        <form
          v-else
          class="space-y-6"
          method="post"
          novalidate
          @submit.prevent="verifyCode"
        >
          <p class="text-sm text-pretty">
            <template v-if="linkOtpId">{{ $t('pages.premium.signIn.linkLanding') }}</template>

            <template v-else>
              {{ $t('pages.premium.signIn.codeSent', { email }) }}

              <button
                :disabled="isBusy"
                class="font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util"
                type="button"
                @click="changeEmail"
              >
                {{ $t('pages.premium.signIn.changeEmail') }}
              </button>
            </template>
          </p>

          <div>
            <label
              class="block text-sm leading-6 font-medium text-base-content-highlight"
              for="otp"
            >
              {{ $t('pages.premium.signIn.codeLabel') }}
            </label>

            <div class="mt-2">
              <input
                id="otp"
                ref="codeInput"
                :readonly="isBusy"
                :value="code"
                autocomplete="one-time-code"
                class="block w-full rounded-md border-0 bg-transparent py-1.5 text-lg tracking-[0.3em] text-base-content-highlight shadow-xs ring-1 ring-base-0/20 ring-inset focus-visible:focus-outline-util"
                enterkeyhint="done"
                inputmode="numeric"
                maxlength="12"
                name="otp"
                pattern="[0-9 \-]*"
                required
                type="text"
                @input="onCodeInput"
              />
            </div>

            <p class="mt-2 text-sm">{{ $t('pages.premium.signIn.codeHelp') }}</p>
          </div>

          <p
            v-if="errorMessage"
            class="text-sm text-red-300"
            role="alert"
          >
            {{ errorMessage }}
          </p>

          <button
            :disabled="isBusy"
            :type="needsNewCode ? 'button' : 'submit'"
            class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util disabled:opacity-60"
            @click="needsNewCode ? (linkOtpId ? changeEmail() : requestCode()) : undefined"
          >
            {{ $t(needsNewCode ? 'pages.premium.signIn.resend' : 'pages.premium.signIn.signInButton') }}
          </button>

          <div
            v-if="!linkOtpId && !needsNewCode"
            class="text-center text-sm"
          >
            <button
              :disabled="isBusy || secondsUntilResend > 0"
              class="min-h-11 font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util disabled:font-normal disabled:text-base-content"
              type="button"
              @click="requestCode"
            >
              {{
                secondsUntilResend > 0
                  ? $t('pages.premium.signIn.resendIn', { seconds: secondsUntilResend })
                  : $t('pages.premium.signIn.resend')
              }}
            </button>
          </div>

          <div
            v-if="showNoEmailHelp"
            class="rounded-md border border-base-0/20 p-4 text-sm text-pretty"
          >
            <p class="font-medium text-base-content-highlight">{{ $t('pages.premium.signIn.noEmailTitle') }}</p>

            <ul class="mt-2 list-disc space-y-1 pl-5">
              <li>{{ $t('pages.premium.signIn.noEmailSpam') }}</li>
              <li>
                {{ $t('pages.premium.signIn.noEmailCheckAddress', { email }) }}

                <button
                  :disabled="isBusy"
                  class="font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util"
                  type="button"
                  @click="changeEmail"
                >
                  {{ $t('pages.premium.signIn.changeEmail') }}
                </button>
              </li>
              <li>
                <a
                  :href="supportHref"
                  class="font-semibold text-primary-400 hover:text-primary-300 focus-visible:focus-outline-util"
                  rel="nofollow noopener noreferrer"
                >
                  {{ $t('pages.premium.signIn.contactSupport') }}
                </a>
              </li>
            </ul>
          </div>
        </form>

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

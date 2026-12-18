<script lang="ts" setup>
  import { useEventListener, useTimestamp } from '@vueuse/core'
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const props = withDefaults(defineProps<{ fixedEmail?: string | null }>(), { fixedEmail: null })
  const emit = defineEmits<{ signedIn: [method: 'otp' | 'link'] }>()

  const { $pocketBase } = useNuxtApp()
  const { t } = useI18n()
  const { lastEmail, signedOutAt, pendingOtp } = usePremiumSignInStorage()

  const codeLength = 6
  const resendDelayMs = 60_000
  const otpLifetimeMs = 10 * 60_000
  const requestOtpKey = 'premium-request-otp'
  const verifyRequestKey = 'premium-auth-with-otp'
  const domainTypos = new Map([
    ['gmial.com', 'gmail.com'],
    ['gamil.com', 'gmail.com'],
    ['gmai.com', 'gmail.com'],
    ['gmail.co', 'gmail.com'],
    ['gmail.con', 'gmail.com'],
    ['gmail.cm', 'gmail.com'],
    ['hotmial.com', 'hotmail.com'],
    ['hotmail.con', 'hotmail.com'],
    ['outlok.com', 'outlook.com'],
    ['outlook.con', 'outlook.com'],
    ['yaho.com', 'yahoo.com'],
    ['yahoo.con', 'yahoo.com'],
    ['icloud.con', 'icloud.com'],
    ['iclod.com', 'icloud.com']
  ])

  const step = ref<'email' | 'code'>('email')
  const email = ref(props.fixedEmail ?? '')
  const code = ref('')
  const pending = props.fixedEmail ? shallowRef<PendingOtp | null>(null) : pendingOtp
  const linkOtpId = ref<string | null>(null)
  const isBusy = ref(false)
  const isVerifying = ref(false)
  const errorMessage = ref('')
  const statusMessage = ref('')
  const needsNewCode = ref(false)
  const now = useTimestamp({ interval: 1000 })

  const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
  const codeInput = useTemplateRef<HTMLInputElement>('codeInput')

  const errorStatus = (error: unknown) => (error instanceof ClientResponseError ? error.status : -1)
  const isAbortError = (error: unknown) => error instanceof ClientResponseError && error.isAbort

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

  function abandonRequests() {
    $pocketBase.cancelRequest(requestOtpKey)
    $pocketBase.cancelRequest(verifyRequestKey)
    isBusy.value = false
    isVerifying.value = false
  }

  useEventListener('storage', (event: StorageEvent) => {
    if (event.key !== premiumSignedOutKey) return

    abandonRequests()
    if (props.fixedEmail) return
    changeEmail()
    email.value = ''
  })

  onMounted(() => {
    if (props.fixedEmail) return

    if (
      pending.value &&
      pending.value.sentAt > (signedOutAt.value || 0) &&
      Date.now() - pending.value.sentAt < otpLifetimeMs
    ) {
      email.value = pending.value.email
      step.value = 'code'
      return
    }

    pending.value = null
    email.value = lastEmail.value ?? ''
  })

  onScopeDispose(abandonRequests)

  async function requestCode() {
    const cleanEmail = normalizeEmail(email.value)
    errorMessage.value = ''
    statusMessage.value = ''

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      errorMessage.value = t('pages.premium.signIn.invalidEmail')
      emailInput.value?.focus()
      return
    }

    if (isBusy.value) return
    isBusy.value = true
    code.value = ''

    try {
      const { otpId } = await $pocketBase.collection('users').requestOTP(cleanEmail, { requestKey: requestOtpKey })
      const isResend = pending.value?.email === cleanEmail
      now.value = Date.now()
      pending.value = { email: cleanEmail, otpId, sentAt: now.value }
      email.value = cleanEmail
      needsNewCode.value = false
      linkOtpId.value = null
      statusMessage.value = isResend
        ? t('pages.premium.signIn.newCodeSent')
        : t('pages.premium.signIn.codeSent', { email: cleanEmail })
      step.value = 'code'
      isBusy.value = false

      await nextTick()
      codeInput.value?.focus()
      if (code.value.length === codeLength && !linkOtpId.value && step.value === 'code') verifyCode()
    } catch (error) {
      if (isAbortError(error)) return

      const status = errorStatus(error)
      errorMessage.value =
        status === 429
          ? t('pages.premium.signIn.waitBeforeResend')
          : status === 400
            ? t('pages.premium.signIn.invalidEmail')
            : t('pages.premium.signIn.networkError')
      isBusy.value = false
    }
  }

  async function verifyCode() {
    const digits = code.value.replace(/\D/g, '')
    const otpId = linkOtpId.value ?? pending.value?.otpId
    errorMessage.value = ''

    if (digits.length !== codeLength || !otpId || isBusy.value) {
      if (digits.length !== codeLength) errorMessage.value = t('pages.premium.signIn.wrongCode')
      return
    }

    isBusy.value = true
    isVerifying.value = true

    try {
      const method = linkOtpId.value ? 'link' : 'otp'
      await $pocketBase
        .collection('users')
        .authWithOTP(otpId, digits, { requestKey: verifyRequestKey, query: { via: method } })

      pending.value = null
      isBusy.value = false
      isVerifying.value = false
      emit('signedIn', method)
    } catch (error) {
      if (isAbortError(error)) return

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

      isBusy.value = false
      isVerifying.value = false
      await nextTick()
      codeInput.value?.focus()
    }
  }

  function onCodeInput(event: Event) {
    const input = event.target as HTMLInputElement
    const digits = input.value.replace(/\D/g, '').slice(0, codeLength)
    const hasChanged = digits !== code.value

    input.value = digits
    code.value = digits

    if (hasChanged && digits.length === codeLength && !linkOtpId.value) verifyCode()
  }

  async function changeEmail() {
    if (isBusy.value) return

    pending.value = null
    linkOtpId.value = null
    code.value = ''
    errorMessage.value = ''
    statusMessage.value = ''
    needsNewCode.value = false
    step.value = 'email'

    await nextTick()
    emailInput.value?.focus()
  }

  function startFromLink(otpId: string, otp: string) {
    abandonRequests()
    needsNewCode.value = false
    linkOtpId.value = otpId
    code.value = otp.replace(/\D/g, '').slice(0, codeLength)
    errorMessage.value = ''
    statusMessage.value = t('pages.premium.signIn.linkLanding')
    step.value = 'code'
  }

  defineExpose({ startFromLink })
</script>

<template>
  <div>
    <p
      aria-live="polite"
      class="sr-only"
      role="status"
    >
      {{ statusMessage }}
    </p>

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
            :aria-describedby="errorMessage ? 'sign-in-error' : undefined"
            :aria-invalid="errorMessage ? 'true' : undefined"
            :readonly="Boolean(fixedEmail) || isBusy"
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
          v-if="emailSuggestion && !fixedEmail"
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
        id="sign-in-error"
        class="text-sm text-red-300"
        role="alert"
      >
        <span class="sr-only">{{ $t('pages.premium.signIn.errorPrefix') }}</span>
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
      <input
        :value="email"
        autocomplete="username"
        hidden
        name="username"
        readonly
        type="text"
      />

      <p class="text-sm text-pretty">
        <template v-if="linkOtpId">{{ $t('pages.premium.signIn.linkLanding') }}</template>

        <template v-else>
          {{ $t('pages.premium.signIn.codeSent', { email }) }}

          <button
            v-if="!fixedEmail"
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
            :aria-describedby="errorMessage ? 'otp-help sign-in-error' : 'otp-help'"
            :aria-invalid="errorMessage ? 'true' : undefined"
            :readonly="isVerifying"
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

        <p
          id="otp-help"
          class="mt-2 text-sm"
        >
          {{ $t('pages.premium.signIn.codeHelp') }}
        </p>
      </div>

      <p
        v-if="errorMessage"
        id="sign-in-error"
        class="text-sm text-red-300"
        role="alert"
      >
        <span class="sr-only">{{ $t('pages.premium.signIn.errorPrefix') }}</span>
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
              v-if="!fixedEmail"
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
  </div>
</template>

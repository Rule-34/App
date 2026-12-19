<script lang="ts" setup>
  import { useTimestamp } from '@vueuse/core'
  import { ClientResponseError } from 'pocketbase'

  const emit = defineEmits<{ signedIn: [] }>()

  const { $pocketBase } = useNuxtApp()
  const { t } = useI18n()
  const { toast } = useLazyToast()
  const { lastEmail, pendingOtp } = usePremiumSignInStorage()

  const codeLength = 6
  const resendDelayMs = 60_000
  const otpLifetimeMs = 10 * 60_000
  const requestOtpKey = 'premium-request-otp'
  const verifyRequestKey = 'premium-auth-with-otp'

  const step = ref<'email' | 'code'>('email')
  const email = ref('')
  const code = ref('')
  const linkOtpId = ref<string | null>(null)
  const isBusy = ref(false)
  const isVerifying = ref(false)
  const errorMessage = ref('')
  const needsNewCode = ref(false)
  const now = useTimestamp({ interval: 1000 })

  const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
  const codeInput = useTemplateRef<HTMLInputElement>('codeInput')

  const errorStatus = (error: unknown) => (error instanceof ClientResponseError ? error.status : -1)
  const isAbortError = (error: unknown) => error instanceof ClientResponseError && error.isAbort

  const secondsUntilResend = computed(() =>
    pendingOtp.value ? Math.max(0, Math.ceil((pendingOtp.value.sentAt + resendDelayMs - now.value) / 1000)) : 0
  )

  function abandonRequests() {
    $pocketBase.cancelRequest(requestOtpKey)
    $pocketBase.cancelRequest(verifyRequestKey)
    isBusy.value = false
    isVerifying.value = false
  }

  onMounted(() => {
    if (pendingOtp.value && Date.now() - pendingOtp.value.sentAt < otpLifetimeMs) {
      email.value = pendingOtp.value.email
      step.value = 'code'
      return
    }

    pendingOtp.value = null
    email.value = lastEmail.value ?? ''
  })

  onScopeDispose(abandonRequests)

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
      const { otpId } = await $pocketBase.collection('users').requestOTP(cleanEmail, { requestKey: requestOtpKey })
      const isResend = step.value === 'code'
      now.value = Date.now()
      pendingOtp.value = { email: cleanEmail, otpId, sentAt: now.value }
      email.value = cleanEmail
      needsNewCode.value = false
      linkOtpId.value = null
      step.value = 'code'
      isBusy.value = false

      void toast.info(
        isResend ? t('pages.premium.signIn.newCodeSent') : t('pages.premium.signIn.codeSent', { email: cleanEmail })
      )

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
    const otpId = linkOtpId.value ?? pendingOtp.value?.otpId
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

      pendingOtp.value = null
      isBusy.value = false
      isVerifying.value = false
      emit('signedIn')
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

    pendingOtp.value = null
    linkOtpId.value = null
    code.value = ''
    errorMessage.value = ''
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
    step.value = 'code'
  }

  defineExpose({ startFromLink })
</script>

<template>
  <div>
    <form
      v-if="step === 'email'"
      method="post"
      novalidate
      @submit.prevent="requestCode"
    >
      <div class="flex h-6 items-center">
        <label
          class="text-sm leading-6 font-medium text-base-content-highlight"
          for="email"
        >
          {{ $t('pages.premium.signIn.emailLabel') }}
        </label>
      </div>

      <div class="mt-2">
        <input
          id="email"
          ref="emailInput"
          v-model="email"
          :aria-describedby="errorMessage ? 'sign-in-error' : undefined"
          :aria-invalid="errorMessage ? 'true' : undefined"
          :class="errorMessage ? 'ring-red-400/70' : 'ring-base-0/20'"
          :readonly="isBusy"
          autocapitalize="off"
          autocomplete="email"
          class="block h-11 w-full rounded-md border-0 bg-transparent px-3 text-base text-base-content-highlight shadow-xs ring-1 ring-inset focus-visible:focus-outline-util md:text-sm"
          enterkeyhint="send"
          inputmode="email"
          name="email"
          required
          spellcheck="false"
          type="email"
        />
      </div>

      <div class="mt-2 min-h-10">
        <p
          v-if="errorMessage"
          id="sign-in-error"
          class="text-sm leading-5 text-red-300"
          role="alert"
        >
          <span class="sr-only">{{ $t('pages.premium.signIn.errorPrefix') }}</span>
          {{ errorMessage }}
        </p>
      </div>

      <button
        :disabled="isBusy"
        class="mt-4 flex h-11 w-full items-center justify-center rounded-md bg-primary-700 px-3 text-sm font-semibold text-base-content-highlight shadow-xs transition-colors hover:bg-primary-600 hover:hover-text-util focus-visible:focus-outline-util active:bg-primary-800 disabled:opacity-60"
        type="submit"
      >
        {{ $t('pages.premium.signIn.sendCode') }}
      </button>

      <div
        aria-hidden="true"
        class="mt-3 h-11"
      />
    </form>

    <form
      v-else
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

      <div class="flex h-6 items-center justify-between gap-2">
        <label
          class="shrink-0 text-sm leading-6 font-medium text-base-content-highlight"
          for="otp"
        >
          {{ $t('pages.premium.signIn.codeLabel') }}
        </label>

        <span
          v-if="!linkOtpId && email"
          class="truncate text-sm leading-6 text-base-content"
        >
          {{ email }}
        </span>
      </div>

      <div class="mt-2">
        <input
          id="otp"
          ref="codeInput"
          :aria-describedby="errorMessage ? 'sign-in-error' : 'otp-help'"
          :aria-invalid="errorMessage ? 'true' : undefined"
          :class="errorMessage ? 'ring-red-400/70' : 'ring-base-0/20'"
          :readonly="isVerifying"
          :value="code"
          autocomplete="one-time-code"
          class="block h-11 w-full rounded-md border-0 bg-transparent px-3 text-lg font-medium tracking-[0.3em] text-base-content-highlight tabular-nums shadow-xs ring-1 ring-inset focus-visible:focus-outline-util"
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

      <div class="mt-2 min-h-10">
        <p
          v-if="errorMessage"
          id="sign-in-error"
          class="text-sm leading-5 text-red-300"
          role="alert"
        >
          <span class="sr-only">{{ $t('pages.premium.signIn.errorPrefix') }}</span>
          {{ errorMessage }}
        </p>

        <p
          v-else
          id="otp-help"
          class="text-sm leading-5 text-base-content"
        >
          {{ $t(linkOtpId ? 'pages.premium.signIn.linkLanding' : 'pages.premium.signIn.codeHelp') }}
        </p>
      </div>

      <button
        :disabled="isBusy"
        :type="needsNewCode ? 'button' : 'submit'"
        class="mt-4 flex h-11 w-full items-center justify-center rounded-md bg-primary-700 px-3 text-sm font-semibold text-base-content-highlight shadow-xs transition-colors hover:bg-primary-600 hover:hover-text-util focus-visible:focus-outline-util active:bg-primary-800 disabled:opacity-60"
        @click="needsNewCode ? (linkOtpId ? changeEmail() : requestCode()) : undefined"
      >
        {{ $t(needsNewCode ? 'pages.premium.signIn.resend' : 'pages.premium.signIn.signInButton') }}
      </button>

      <div class="mt-3 flex h-11 items-center justify-between gap-4 text-sm">
        <button
          v-if="!linkOtpId && !needsNewCode"
          :disabled="isBusy || secondsUntilResend > 0"
          class="inline-flex h-11 items-center font-semibold text-primary-400 tabular-nums transition-colors hover:text-primary-300 focus-visible:focus-outline-util disabled:font-normal disabled:text-base-content"
          type="button"
          @click="requestCode"
        >
          {{
            secondsUntilResend > 0
              ? $t('pages.premium.signIn.resendIn', { seconds: secondsUntilResend })
              : $t('pages.premium.signIn.resend')
          }}
        </button>

        <button
          v-if="!linkOtpId"
          :disabled="isBusy"
          class="ml-auto inline-flex h-11 shrink-0 items-center font-semibold text-primary-400 transition-colors hover:text-primary-300 focus-visible:focus-outline-util disabled:opacity-60"
          type="button"
          @click="changeEmail"
        >
          {{ $t('pages.premium.signIn.changeEmail') }}
        </button>
      </div>
    </form>
  </div>
</template>

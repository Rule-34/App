<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const emit = defineEmits<{ signedIn: [] }>()

  const { $pocketBase } = useNuxtApp()
  const { t } = useI18n()

  const codeLength = 6
  const resendDelaySeconds = 60
  const otpLifetimeMs = 10 * 60 * 1000

  type PendingOtp = { email: string; otpId: string; sentAt: number }

  const step = ref<'email' | 'code'>('email')
  const email = ref('')
  const code = ref('')
  const pending = shallowRef<PendingOtp | null>(null)
  /** Set when the visitor arrived from the email's button: the code is filled, they confirm with one press. */
  const linkOtpId = ref<string | null>(null)

  const isBusy = ref(false)
  const errorMessage = ref('')
  const statusMessage = ref('')
  const needsNewCode = ref(false)
  const now = ref(Date.now())

  const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
  const codeInput = useTemplateRef<HTMLInputElement>('codeInput')

  const secondsUntilResend = computed(() =>
    pending.value ? Math.max(0, Math.ceil((pending.value.sentAt + resendDelaySeconds * 1000 - now.value) / 1000)) : 0
  )

  /** After a minute without a code, show the help automatically. */
  const showNoEmailHelp = computed(() => step.value === 'code' && !linkOtpId.value && secondsUntilResend.value === 0)

  const emailSuggestion = computed(() => suggestEmail(normalizeEmail(email.value)))

  const supportHref = computed(
    () => `mailto:${project.email}?subject=${encodeURIComponent(t('pages.premium.signIn.supportEmailSubject'))}`
  )

  let clock: ReturnType<typeof setInterval> | undefined

  onMounted(() => {
    clock = setInterval(() => (now.value = Date.now()), 1000)

    const stored = readPending()

    // Keep the code step across a reload (iOS often reloads the tab after a trip to the Mail app)
    if (stored && Date.now() - stored.sentAt < otpLifetimeMs) {
      pending.value = stored
      email.value = stored.email
      step.value = 'code'
      return
    }

    email.value = localStorage.getItem(premiumLastEmailKey) ?? ''
  })

  onBeforeUnmount(() => clearInterval(clock))

  function readPending(): PendingOtp | null {
    try {
      const value = JSON.parse(sessionStorage.getItem(premiumPendingOtpKey) ?? 'null') as PendingOtp | null

      return value && typeof value.otpId === 'string' && typeof value.email === 'string' ? value : null
    } catch {
      return null
    }
  }

  function writePending(value: PendingOtp | null) {
    if (value) {
      sessionStorage.setItem(premiumPendingOtpKey, JSON.stringify(value))
    } else {
      sessionStorage.removeItem(premiumPendingOtpKey)
    }
  }

  const errorStatus = (error: unknown) => (error instanceof ClientResponseError ? error.status : -1)

  async function requestCode() {
    const cleanEmail = normalizeEmail(email.value)

    errorMessage.value = ''
    statusMessage.value = ''

    if (!isValidEmail(cleanEmail)) {
      errorMessage.value = t('pages.premium.signIn.invalidEmail')
      emailInput.value?.focus()
      return
    }

    if (isBusy.value) {
      return
    }

    isBusy.value = true
    code.value = ''

    try {
      // The same answer for every address, so the page never reveals who has Premium
      const { otpId } = await $pocketBase.collection('users').requestOTP(cleanEmail, { requestKey: null })
      pending.value = { email: cleanEmail, otpId, sentAt: Date.now() }
      now.value = Date.now()
      writePending(pending.value)

      email.value = cleanEmail
      needsNewCode.value = false
      linkOtpId.value = null
      statusMessage.value = t('pages.premium.signIn.codeSent', { email: cleanEmail })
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

    if (isBusy.value) {
      return
    }

    isBusy.value = true

    try {
      // One try per code: each wrong code counts against the account's limit, so the page checks the code against the
      // newest email's id only. `via` labels the login event PocketBase records (`pb_hooks/login_events.pb.js`).
      await $pocketBase
        .collection('users')
        .authWithOTP(otpId, digits, { query: { via: linkOtpId.value ? 'link' : 'otp' } })

      const record = $pocketBase.authStore.record

      if (typeof record?.email === 'string') {
        localStorage.setItem(premiumLastEmailKey, normalizeEmail(record.email))
      }

      writePending(null)
      emit('signedIn')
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

    // Vue patches the field only when the state changes, so a dropped character would stay on screen
    input.value = digits
    code.value = digits

    // Typed or pasted ("123 456" too) and complete: no need to press the button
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
    statusMessage.value = ''
    needsNewCode.value = false
    step.value = 'email'

    await nextTick()
    emailInput.value?.focus()
  }

  /** The email's button opens a link with the code. Fill it, but wait for a press: link scanners open links too. */
  function startFromLink(otpId: string, otp: string) {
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

    <!-- Step 1: email -->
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

    <!-- Step 2: code -->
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

        <p class="mt-2 text-sm">
          {{ $t('pages.premium.signIn.codeHelp') }}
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
        v-if="needsNewCode"
        :disabled="isBusy"
        class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util disabled:opacity-60"
        type="button"
        @click="linkOtpId ? changeEmail() : requestCode()"
      >
        {{ $t('pages.premium.signIn.resend') }}
      </button>

      <button
        v-else
        :disabled="isBusy"
        class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util disabled:opacity-60"
        type="submit"
      >
        {{ $t('pages.premium.signIn.signInButton') }}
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
  </div>
</template>

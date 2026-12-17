<script lang="ts" setup>
  import { ClientResponseError } from 'pocketbase'
  import { project } from '~~/config/project'

  const props = withDefaults(
    defineProps<{
      /** Verify a known address (dashboard): the email field is read-only. */
      fixedEmail?: string | null
    }>(),
    { fixedEmail: null }
  )

  const emit = defineEmits<{
    signedIn: [method: 'otp' | 'link']
  }>()

  const { $pocketBase } = useNuxtApp()
  const { t } = useI18n()

  const codeLength = 6
  const resendDelaySeconds = 60
  const otpLifetimeMs = 10 * 60 * 1000

  type PendingOtp = {
    email: string
    otpId: string
    sentAt: number
  }

  const step = ref<'email' | 'code'>('email')
  const email = ref(props.fixedEmail ?? '')
  const code = ref('')
  const pending = shallowRef<PendingOtp | null>(null)
  /** Set when the visitor arrived from the email's button: the code is filled, they confirm with one press. */
  const linkOtpId = ref<string | null>(null)

  const isBusy = ref(false)
  /** The code field is read-only while its code is checked: an edit then would show the old code's result. */
  const isVerifying = ref(false)
  const errorMessage = ref('')
  const statusMessage = ref('')
  const needsNewCode = ref(false)
  const now = ref(Date.now())

  const emailInput = useTemplateRef<HTMLInputElement>('emailInput')
  const codeInput = useTemplateRef<HTMLInputElement>('codeInput')

  const secondsUntilResend = computed(() => {
    if (!pending.value) {
      return 0
    }

    return Math.max(0, Math.ceil((pending.value.sentAt + resendDelaySeconds * 1000 - now.value) / 1000))
  })

  /** After a minute without a code, show the help automatically. */
  const showNoEmailHelp = computed(() => step.value === 'code' && !linkOtpId.value && secondsUntilResend.value === 0)

  const emailSuggestion = computed(() => suggestEmail(normalizeEmail(email.value)))

  const supportHref = computed(
    () => `mailto:${project.email}?subject=${encodeURIComponent(t('pages.premium.signIn.supportEmailSubject'))}`
  )

  let clock: ReturnType<typeof setInterval> | undefined

  onMounted(() => {
    clock = setInterval(() => (now.value = Date.now()), 1000)

    if (props.fixedEmail) {
      return
    }

    window.addEventListener('storage', onStorage)

    const stored = readPending()
    const signedOutAt = Number(safeLocalStorageGet(premiumSignedOutKey))

    // Keep the code step across a reload (iOS often reloads the tab after a trip to the Mail app)
    if (stored && stored.sentAt > signedOutAt && Date.now() - stored.sentAt < otpLifetimeMs) {
      pending.value = stored
      email.value = stored.email
      step.value = 'code'
      return
    }

    email.value = safeLocalStorageGet(premiumLastEmailKey) ?? ''
  })

  /** PocketBase's name for the code check in flight, to give up on it. */
  const verifyRequestKey = 'premium-auth-with-otp'

  /** Counts the times the form moved on: an answer to a request from before is dropped. */
  let generation = 0

  /** Gives up on the requests in flight. */
  function abandonRequests() {
    generation += 1
    // Cancelled, so that a late answer can't sign anyone in
    $pocketBase.cancelRequest(verifyRequestKey)
    isBusy.value = false
    isVerifying.value = false
  }

  /** Another tab signed out: the next person on this device must not see the address left here. */
  function onStorage(event: StorageEvent) {
    if (event.key !== premiumSignedOutKey) {
      return
    }

    abandonRequests()
    changeEmail()
    email.value = ''
  }

  onBeforeUnmount(() => {
    window.removeEventListener('storage', onStorage)
    clearInterval(clock)
    abandonRequests()
  })

  function readPending(): PendingOtp | null {
    try {
      const value = JSON.parse(sessionStorage.getItem(premiumPendingOtpKey) ?? 'null') as PendingOtp | null

      if (value && typeof value.otpId === 'string' && typeof value.email === 'string') {
        return value
      }
    } catch {
      // Ignore unreadable storage
    }

    return null
  }

  function writePending(value: PendingOtp | null) {
    // The dashboard check is tied to the account, not to a pending sign-in
    if (props.fixedEmail) {
      return
    }

    try {
      if (value) {
        sessionStorage.setItem(premiumPendingOtpKey, JSON.stringify(value))
      } else {
        sessionStorage.removeItem(premiumPendingOtpKey)
      }
    } catch {
      // Private mode can refuse storage; the flow still works in this tab
    }
  }

  function errorStatus(error: unknown) {
    return error instanceof ClientResponseError ? error.status : -1
  }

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
    // Cleared before the request, so a code typed while it is in flight is kept
    code.value = ''
    let isSent = false
    const startedAt = generation

    try {
      // The same answer for every address, so the page never reveals who has Premium
      const { otpId } = await $pocketBase.collection('users').requestOTP(cleanEmail, { requestKey: null })

      // The visitor has left the page, or a link has taken over, meanwhile
      if (startedAt !== generation) {
        return
      }

      const isResend = pending.value?.email === cleanEmail

      pending.value = { email: cleanEmail, otpId, sentAt: Date.now() }
      now.value = Date.now()
      writePending(pending.value)

      email.value = cleanEmail
      needsNewCode.value = false
      linkOtpId.value = null
      statusMessage.value = isResend
        ? t('pages.premium.signIn.newCodeSent')
        : t('pages.premium.signIn.codeSent', { email: cleanEmail })
      step.value = 'code'
      isSent = true

      await nextTick()
      codeInput.value?.focus()
    } catch (error) {
      if (startedAt !== generation) {
        return
      }

      const status = errorStatus(error)

      if (status === 429) {
        errorMessage.value = t('pages.premium.signIn.waitBeforeResend')
      } else if (status === 400) {
        errorMessage.value = t('pages.premium.signIn.invalidEmail')
      } else {
        errorMessage.value = t('pages.premium.signIn.networkError')
      }
    } finally {
      if (startedAt === generation) {
        isBusy.value = false
      }
    }

    // The visitor pasted the code while the request was running. Not after a failed resend: it may be the code of the
    // email that was asked for, and checking it against the older one would waste a try
    if (startedAt === generation && isSent && code.value.length === codeLength) {
      verifyCode()
    }
  }

  async function verifyCode() {
    const digits = code.value.replace(/\D/g, '')
    const otpId = linkOtpId.value ?? pending.value?.otpId

    errorMessage.value = ''

    if (digits.length !== codeLength || !otpId || isBusy.value) {
      if (digits.length !== codeLength) {
        errorMessage.value = t('pages.premium.signIn.wrongCode')
      }

      return
    }

    isBusy.value = true
    isVerifying.value = true
    const startedAt = generation

    try {
      const method = linkOtpId.value ? 'link' : 'otp'

      // One try per code: each wrong code counts against the account's limit, so an older email's code is not retried
      // with its own id. The page asks for the code from the newest email. `via` labels the server-side login event.
      await $pocketBase
        .collection('users')
        .authWithOTP(otpId, digits, { requestKey: verifyRequestKey, query: { via: method } })

      // No `generation` check: the session is saved by now, so the form must act on it even if it has moved on
      writePending(null)
      emit('signedIn', method)
    } catch (error) {
      if (startedAt !== generation) {
        return
      }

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
      if (startedAt === generation) {
        isBusy.value = false
        isVerifying.value = false
      }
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
    // A request in flight would reopen the code step for the old address when it returns
    if (isBusy.value) {
      return
    }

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

  function applySuggestion() {
    if (emailSuggestion.value) {
      email.value = emailSuggestion.value
    }
  }

  /** The email's button opens `?otpId=&otp=`. Fill the code but wait for a press: link scanners open links too. */
  function startFromLink(otpId: string, otp: string) {
    // A link pasted into the open tab replaces whatever the form was doing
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
            @click="applySuggestion"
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

    <!-- Step 2: code -->
    <form
      v-else
      class="space-y-6"
      method="post"
      novalidate
      @submit.prevent="verifyCode"
    >
      <!-- Lets password managers pair the code with the account -->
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
            :readonly="isVerifying"
            :aria-describedby="errorMessage ? 'otp-help sign-in-error' : 'otp-help'"
            :aria-invalid="errorMessage ? 'true' : undefined"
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
        v-if="needsNewCode && !linkOtpId"
        :disabled="isBusy"
        class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util disabled:opacity-60"
        type="button"
        @click="requestCode"
      >
        {{ $t('pages.premium.signIn.resend') }}
      </button>

      <button
        v-else-if="needsNewCode"
        class="flex min-h-11 w-full items-center justify-center rounded-md bg-primary-500 px-3 py-1.5 text-sm leading-6 font-semibold text-base-content-highlight shadow-xs hover:bg-primary-400 hover:hover-text-util focus-visible:focus-outline-util"
        type="button"
        @click="changeEmail"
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

<script lang="ts" setup>
  import { until, useScriptTag } from '@vueuse/core'

  type Turnstile = {
    render: (container: HTMLElement, options: Record<string, unknown>) => string
    reset: (widgetId: string) => void
  }

  const turnstileWindow = () => window as Window & { turnstile?: Turnstile }
  const maxTurnstileWaitMs = 3000

  const { t } = useI18n()
  const localePath = useLocalePath()
  const { turnstileSiteKey } = useRuntimeConfig().public
  const signup = useNewsletterSignup()

  // Set in the browser only: shared HTML could carry another origin, and hydration does not fix attributes
  const origin = ref('')
  onMounted(() => (origin.value = window.location.origin))

  const redirects = computed(() => {
    const page = origin.value + localePath('/newsletter')

    return {
      redirect_after_subscription_pending: page,
      redirect_after_already_subscribed: `${page}?state=already`,
      redirect_after_subscribed: `${page}?state=confirmed`
    }
  })

  const turnstileContainer = useTemplateRef('turnstileContainer')
  const turnstileScript = useScriptTag(
    'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
    undefined,
    { manual: true }
  )
  const token = ref('')
  const turnstileFailed = ref(false)
  let widget: Promise<string | undefined> | undefined

  function loadTurnstile() {
    if (!turnstileSiteKey) return

    widget ??= turnstileScript
      .load()
      .then(() =>
        turnstileWindow().turnstile!.render(turnstileContainer.value!, {
          sitekey: turnstileSiteKey,
          appearance: 'interaction-only',
          'response-field': false,
          callback: (value: string) => (token.value = value),
          'expired-callback': () => (token.value = ''),
          'error-callback': () => {
            turnstileFailed.value = true
          }
        })
      )
      // Blocked by the browser or an extension: send without the token, the mail tool then runs its own check
      .catch((error) => {
        console.warn('Turnstile is unavailable', error)
        turnstileFailed.value = true
        return undefined
      })
  }

  /** A token works once, so get a new one after the browser has read the form */
  function renewToken() {
    setTimeout(async () => {
      const widgetId = await widget

      token.value = ''
      if (widgetId) turnstileWindow().turnstile?.reset(widgetId)
    })
  }

  function onFocusIn(event: FocusEvent) {
    if ((event.target as HTMLInputElement | null)?.type === 'email') loadTurnstile()
  }

  let isWaiting = false

  async function onSubmit(event: SubmitEvent) {
    const form = event.target as HTMLFormElement

    if (isWaiting) {
      event.preventDefault()
      return
    }

    const emailInput = form.elements.namedItem('email') as HTMLInputElement | null
    const email = emailInput?.value ?? ''
    signup.value = { email, sentAt: Date.now() }

    if (!turnstileSiteKey) return

    if (token.value || turnstileFailed.value) {
      renewToken()
      return
    }

    event.preventDefault()
    isWaiting = true
    loadTurnstile()

    // A tab opened after the wait counts as a pop-up, so open it now, during the tap
    const tabName = `newsletter-${Date.now()}`
    const tab = window.open('', tabName)
    if (tab) tab.opener = null

    await until(() => Boolean(token.value) || turnstileFailed.value).toBe(true, { timeout: maxTurnstileWaitMs })
    await nextTick()

    if (emailInput) emailInput.value = email
    form.target = tab ? tabName : '_self'
    form.submit()
    form.target = '_blank'

    isWaiting = false
    renewToken()
  }
</script>

<template>
  <form
    action="https://mailcoach.akbal.dev/subscribe/a97031df-b6c5-47f3-8c09-1d373fcc907d"
    method="post"
    target="_blank"
    @focusin="onFocusIn"
    @submit="onSubmit"
  >
    <slot />

    <!-- Honeypot -->
    <div style="position: absolute; left: -9999px">
      <label for="name">{{ t('pages.newsletter.nameLabel') }}</label>
      <input
        id="name"
        autocomplete="off"
        name="name"
        tabindex="-1"
        type="text"
      />
    </div>

    <template v-if="origin">
      <input
        v-for="(value, name) in redirects"
        :key="name"
        :name="name"
        :value="value"
        type="hidden"
      />
    </template>

    <input
      v-if="token"
      :value="token"
      name="cf-turnstile-response"
      type="hidden"
    />

    <!-- Off screen: the visitor must not see the check -->
    <div
      v-if="turnstileSiteKey"
      ref="turnstileContainer"
      style="position: absolute; left: -9999px"
    />
  </form>
</template>

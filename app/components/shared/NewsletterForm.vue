<script lang="ts">
  import { useScriptTag } from '@vueuse/core'

  let runtimeSiteKeyPromise: Promise<string> | undefined
  let runtimeSiteKeyResolved = false
</script>

<script lang="ts" setup>
  type Turnstile = {
    render: (container: HTMLElement, options: Record<string, unknown>) => string
    reset: (widgetId: string) => void
  }

  const turnstileWindow = () => window as Window & { turnstile?: Turnstile }
  const maxTurnstileWaitMs = 3000

  const { t } = useI18n()
  const localePath = useLocalePath()
  const nuxtApp = useNuxtApp()
  const runtimeConfig = useRuntimeConfig()
  const signup = useNewsletterSignup()

  const siteKey = ref(runtimeConfig.public.turnstileSiteKey)
  // Prerendered and client-only shells carry the build-time config, so refresh from the live server once
  const isStaticShell = Boolean(nuxtApp.payload.prerenderedAt) || !nuxtApp.payload.serverRendered
  const needsRuntimeSiteKey = import.meta.client && !siteKey.value && isStaticShell

  function resolveSiteKey(): Promise<string> {
    if (siteKey.value || !needsRuntimeSiteKey) return Promise.resolve(siteKey.value)

    runtimeSiteKeyPromise ??= $fetch<{ turnstileSiteKey?: string }>('/api/newsletter-config')
      .then((data) => {
        const key = typeof data.turnstileSiteKey === 'string' ? data.turnstileSiteKey : ''
        runtimeConfig.public.turnstileSiteKey = key
        return key
      })
      .catch(() => '')
      .finally(() => {
        runtimeSiteKeyResolved = true
      })

    return runtimeSiteKeyPromise.then((key) => {
      siteKey.value = key
      return key
    })
  }

  // Set in the browser only: shared HTML could carry another origin, and hydration does not fix attributes
  const origin = ref('')
  onMounted(() => {
    origin.value = window.location.origin
    if (needsRuntimeSiteKey) void resolveSiteKey()
  })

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
  let waiters: (() => void)[] = []

  function notifyWaiters() {
    for (const resolve of waiters) resolve()
    waiters = []
  }

  function waitForTurnstile(timeoutMs: number) {
    if (token.value || turnstileFailed.value || timeoutMs <= 0) return Promise.resolve()

    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      waiters.push(done)
    })
  }

  onUnmounted(() => {
    turnstileFailed.value = true
    notifyWaiters()
  })

  async function loadTurnstile() {
    const key = await resolveSiteKey()
    if (!key) return

    await nextTick()
    if (!turnstileContainer.value) return

    widget ??= turnstileScript
      .load()
      .then(() => {
        if (!turnstileContainer.value) return undefined

        return turnstileWindow().turnstile!.render(turnstileContainer.value, {
          sitekey: key,
          appearance: 'interaction-only',
          'response-field': false,
          callback: (value: string) => {
            token.value = value
            notifyWaiters()
          },
          'expired-callback': () => {
            token.value = ''
          },
          'error-callback': () => {
            turnstileFailed.value = true
            notifyWaiters()
          }
        })
      })
      // Blocked by the browser or an extension: send without the token, the mail tool then runs its own check
      .catch((error) => {
        console.warn('Turnstile is unavailable', error)
        turnstileFailed.value = true
        notifyWaiters()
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
    if ((event.target as HTMLInputElement | null)?.type === 'email') void loadTurnstile()
  }

  function submitForm(
    form: HTMLFormElement,
    emailInput: HTMLInputElement | null,
    action: string,
    fields: [string, string][],
    target: string
  ) {
    if (form.isConnected) {
      if (emailInput) emailInput.value = fields[0]?.[1] ?? ''
      form.target = target
      form.submit()
      form.target = '_blank'
      return
    }

    // If a modal unmounted the form during the Turnstile wait, submit a temporary connected form instead
    const fallback = document.createElement('form')
    fallback.method = 'post'
    fallback.action = action
    fallback.target = target
    fallback.style.display = 'none'

    for (const [name, value] of fields) {
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = name
      input.value = value
      fallback.append(input)
    }

    document.body.append(fallback)
    fallback.submit()
    fallback.remove()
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

    if (!siteKey.value && (!needsRuntimeSiteKey || runtimeSiteKeyResolved)) return

    if (siteKey.value && (token.value || turnstileFailed.value)) {
      renewToken()
      return
    }

    event.preventDefault()
    isWaiting = true

    const action = form.action
    const fields: [string, string][] = [
      ['email', email],
      ['name', (form.elements.namedItem('name') as HTMLInputElement | null)?.value ?? ''],
      ...(origin.value ? Object.entries(redirects.value) : [])
    ]

    // A tab opened after the wait counts as a pop-up, so open it now, during the tap.
    // Do not clear tab.opener before submit: WebKit refuses to target a disowned named window and opens a second tab.
    const tabName = `newsletter-${Date.now()}`
    const tab = window.open('', tabName)

    const deadline = Date.now() + maxTurnstileWaitMs
    const key = await Promise.race([
      resolveSiteKey(),
      new Promise<string>((resolve) => setTimeout(() => resolve(''), maxTurnstileWaitMs))
    ])

    if (key) {
      void loadTurnstile()
      await waitForTurnstile(deadline - Date.now())
      await nextTick()
    }

    if (token.value) fields.push(['cf-turnstile-response', token.value])
    submitForm(form, emailInput, action, fields, tab ? tabName : '_self')
    // Clear opener only after submit() has targeted the named tab so WebKit does not open a second tab
    if (tab) tab.opener = null

    isWaiting = false
    if (key && form.isConnected) renewToken()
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
      v-if="siteKey"
      ref="turnstileContainer"
      style="position: absolute; left: -9999px"
    />
  </form>
</template>

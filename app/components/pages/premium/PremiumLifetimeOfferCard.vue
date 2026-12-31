<script lang="ts" setup>
  import { CheckIcon, XMarkIcon } from '@heroicons/vue/20/solid'
  import { getSaleEnd } from '~/composables/useActivePromotion'

  const props = defineProps<{
    email: string | null
    canAutoCancelPlan: boolean
  }>()

  const emit = defineEmits<{
    dismiss: []
  }>()

  const { activePromotion, checkoutUrl, planPricing } = useActivePromotion()
  const plans = usePremiumPlans(planPricing)
  const { formatEnd } = useSaleFormat()
  const { t, locale } = useI18n()

  const activeSale = computed(() => (activePromotion.value?.discountPercent ? activePromotion.value : null))
  const lifetimePlan = computed(() => plans.value.find((plan) => plan.key === 'lifetime')!)
  const lifetimeCardLink = computed(() => lifetimePlan.value.links.find((link) => link.category === 'creditCard')!)

  function formatEur(amount: number) {
    return t('pages.premium.dashboard.lifetimeOffer.price', {
      price: formatPrice(amount, locale.value)
    })
  }

  const currentPrice = computed(() => formatEur(lifetimePlan.value.price))
  const originalPrice = computed(() =>
    activeSale.value && lifetimePlan.value.originalPrice !== undefined
      ? formatEur(lifetimePlan.value.originalPrice)
      : null
  )

  const saleUntilText = computed(() => {
    if (!activeSale.value) return null

    return t('pages.premium.dashboard.lifetimeOffer.saleUntil', {
      sale: t(activeSale.value.title),
      date: formatEnd(getSaleEnd(activeSale.value)).date
    })
  })

  const checkoutHref = computed(() => {
    const base = checkoutUrl('lifetime', lifetimeCardLink.value)
    const trimmedEmail = props.email?.trim()
    if (!trimmedEmail) return base

    const url = new URL(base)
    url.searchParams.set('email', trimmedEmail)
    return url.href
  })

  type MatomoWindow = Window & { _paq?: { push: (event: unknown[]) => void } }

  const eventName = computed(() => activeSale.value?.id ?? 'full-price')

  function trackMatomoEvent(action: 'Lifetime Offer View' | 'Lifetime Offer Click') {
    if (!import.meta.client) return

    const matomoWindow = window as MatomoWindow
    const queue = (matomoWindow._paq ??= [] as unknown[][])
    queue.push(['trackEvent', 'Premium', action, eventName.value])
  }

  let isActive = true
  let hasTrackedView = false

  function trackViewOnce() {
    if (hasTrackedView) return
    hasTrackedView = true
    trackMatomoEvent('Lifetime Offer View')
  }

  onBeforeUnmount(() => {
    isActive = false
  })

  onMounted(() => {
    onNuxtReady(() => {
      if (!isActive) return
      trackViewOnce()
    })
  })

  function onCheckoutClick() {
    trackViewOnce()
    trackMatomoEvent('Lifetime Offer Click')
  }

  function onCheckoutAuxClick(event: MouseEvent) {
    if (event.button === 1) {
      trackViewOnce()
      trackMatomoEvent('Lifetime Offer Click')
    }
  }
</script>

<template>
  <section
    aria-labelledby="lifetime-offer-heading"
    class="relative mt-6 overflow-clip rounded-2xl bg-base-1000 bg-linear-to-br from-primary-950 via-primary-950/55 to-accent-950/70 p-5 text-sm text-base-content-highlight ring-1 ring-primary-400/40 ring-inset sm:p-6"
    data-testid="lifetime-offer-card"
  >
    <span
      aria-hidden="true"
      class="pointer-events-none absolute -top-9 -right-1.5 text-[150px] leading-none font-bold text-primary-400/12 select-none"
    >
      ∞
    </span>

    <button
      :aria-label="t('pages.premium.dashboard.lifetimeOffer.dismiss')"
      class="absolute top-2.5 right-2.5 z-10 inline-flex h-11 w-11 items-center justify-center rounded-lg text-base-content-highlight/80 transition-colors hover:bg-base-0/10 hover:text-base-0 focus-visible:focus-outline-util sm:top-3 sm:right-3"
      data-testid="lifetime-offer-dismiss"
      type="button"
      @click="emit('dismiss')"
    >
      <XMarkIcon
        aria-hidden="true"
        class="h-5 w-5"
      />
    </button>

    <div class="relative">
      <div class="pr-11">
        <span
          v-if="activeSale"
          class="inline-block rounded-full bg-primary-500 px-2.5 py-0.5 text-xs leading-[18px] font-extrabold text-base-1000"
          data-testid="lifetime-offer-badge"
        >
          {{ t('promotions.percentOff', { percent: activeSale.discountPercent }) }}
        </span>

        <h2
          id="lifetime-offer-heading"
          :class="activeSale ? 'mt-2' : ''"
          class="text-[22px] leading-7 font-extrabold tracking-tight text-base-0"
        >
          {{ t('pages.premium.dashboard.lifetimeOffer.headlineStart') }}
          <br class="sm:hidden" />
          {{ t('pages.premium.dashboard.lifetimeOffer.headlineEnd') }}
        </h2>
      </div>

      <p class="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span
          v-if="originalPrice"
          class="text-[17px] font-medium text-base-content-highlight/70 line-through"
          data-testid="lifetime-offer-original-price"
        >
          {{ originalPrice }}
        </span>
        <span
          class="text-[34px] leading-[38px] font-extrabold tracking-tight text-base-0"
          data-testid="lifetime-offer-price"
        >
          {{ currentPrice }}
        </span>
        <span class="text-sm text-base-content-highlight/85">
          {{ t('pages.premium.dashboard.lifetimeOffer.oneTime') }}
        </span>
      </p>

      <p
        v-if="saleUntilText"
        class="mt-1 text-xs leading-[18px] text-base-content-highlight/80"
        data-testid="lifetime-offer-sale-until"
      >
        {{ saleUntilText }}
      </p>

      <ul class="mt-3 space-y-1.5 text-sm text-base-content-highlight">
        <li class="flex items-start gap-2">
          <CheckIcon
            aria-hidden="true"
            class="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
          />
          <span>{{ t('pages.premium.dashboard.lifetimeOffer.benefitNoRenewals') }}</span>
        </li>
        <li class="flex items-start gap-2">
          <CheckIcon
            aria-hidden="true"
            class="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
          />
          <span>{{ t('pages.premium.dashboard.lifetimeOffer.benefitSameAccount') }}</span>
        </li>
      </ul>

      <a
        :href="checkoutHref"
        class="matomo_ignore mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-primary-700 px-4 py-3 text-center text-base font-bold text-base-0 transition-colors hover:bg-primary-600 focus-visible:focus-outline-util active:bg-primary-800 sm:w-auto sm:min-w-72 sm:px-5"
        data-sentry-block
        data-testid="lifetime-offer-cta"
        rel="nofollow noopener noreferrer"
        target="_blank"
        @auxclick="onCheckoutAuxClick"
        @click="onCheckoutClick"
      >
        {{ t('pages.premium.dashboard.lifetimeOffer.cta', { price: currentPrice }) }}
      </a>

      <p
        v-if="canAutoCancelPlan"
        class="mt-2.5 text-center text-xs leading-[18px] text-base-content-highlight/80 sm:text-left"
        data-testid="lifetime-offer-auto-cancel-note"
      >
        {{ t('pages.premium.dashboard.lifetimeOffer.autoCancelNote') }}
      </p>
    </div>
  </section>
</template>

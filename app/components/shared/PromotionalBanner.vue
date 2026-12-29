<script lang="ts" setup>
  import { XMarkIcon } from '@heroicons/vue/20/solid'
  import { getSaleEnd } from '~/composables/useActivePromotion'

  /** Off on the Premium page, where the plan cards already are */
  defineProps<{ compareLink?: boolean }>()

  const { activePromotion, shouldShow, dismiss, bannerUrl, planPricing, now } = useActivePromotion()
  const plans = usePremiumPlans(planPricing)
  const hydrated = useAuthHydrated()
  const localePath = useLocalePath()
  const { t, locale } = useI18n()

  const saleEnd = computed(() => (activePromotion.value ? getSaleEnd(activePromotion.value) : null))
  const money = (amount: number) => `€${formatPrice(amount, locale.value)}`

  const rows = computed(() =>
    (['monthly', 'yearly', '30days', 'lifetime'] as const).map((key) => {
      const plan = plans.value.find((p) => p.key === key)!
      const savedCents = Math.round(plan.originalPrice! * 100) - Math.round(plan.price * 100)

      return {
        ...plan,
        href: bannerUrl(
          key,
          plan.links.find((link) => link.category === 'creditCard')!,
          'new'
        ),
        note: {
          monthly: () => t('promotions.banner.renews'),
          yearly: () => t('promotions.banner.chargedToday', { price: money(plan.checkoutPrice) }),
          '30days': () => t('promotions.banner.doesNotRenew'),
          lifetime: () => t('promotions.banner.savePayOnce', { amount: money(savedCents / 100) })
        }[key]()
      }
    })
  )

  const version = useBannerVersion()
  const banner = useTemplateRef('banner')
  // Also the view tracking: nothing renders under this ref while the old banner shows
  const { isSeen, track } = useBannerTracking(banner, 'new')

  function close() {
    track('Banner Close')
    dismiss()
  }
</script>

<template>
  <LazyPromotionalBannerOld v-if="version === 'old'" />

  <div
    v-else-if="hydrated && shouldShow && activePromotion && saleEnd"
    ref="banner"
    :class="{ 'is-seen': isSeen }"
    class="relative mx-auto w-full max-w-md pt-4"
    data-testid="sale-banner"
  >
    <div
      class="relative rounded-2xl bg-base-1000/80 bg-radial-[120%_70%_at_50%_0] from-primary-900/60 to-70% px-3 py-4 ring-2 ring-primary-500/40 backdrop-blur-sm min-[390px]:px-4"
    >
      <button
        :aria-label="t('common.closePromotionalBanner')"
        class="absolute -top-4 -right-4 rounded-full bg-base-1000 p-1.5 ring-2 ring-base-0/20 ring-inset hover:hover-bg-util hover:hover-text-util focus-visible:focus-outline-util"
        type="button"
        @click="close"
      >
        <XMarkIcon
          aria-hidden="true"
          class="h-6 w-6"
        />
      </button>

      <h2 class="text-center font-bold text-balance text-base-content-highlight">
        <span class="block text-sm">
          {{ t(activePromotion.title) }}
        </span>
        <span class="block text-[2.125rem] leading-tight font-extrabold tracking-tight text-primary-400">
          <span v-if="activePromotion.emoji">{{ activePromotion.emoji }} </span>
          {{ t('promotions.percentOff', { percent: activePromotion.discountPercent }) }}
        </span>
        <span class="block text-lg leading-6">{{ t('promotions.banner.everyPlan') }}</span>
      </h2>

      <p class="mt-0.5 text-center text-sm font-medium text-balance text-base-content-highlight">
        {{ t('promotions.banner.benefits') }}
      </p>

      <SaleTimeLeft
        :ends-at="saleEnd"
        :now="now"
        class="my-2.5"
      />

      <ul class="space-y-1.5">
        <li
          v-for="(row, index) in rows"
          :key="row.key"
          :style="{ '--row': index }"
        >
          <a
            :class="row.key === 'yearly' ? 'bg-primary-500/15 ring-2 ring-primary-400' : 'ring-1 ring-base-0/20'"
            :data-plan="row.key"
            :href="row.href"
            class="flex min-h-11 items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-2.5 hover:bg-primary-500/25 focus-visible:focus-outline-util"
            rel="nofollow noopener noreferrer"
            target="_blank"
            @click="track('Banner Plan Click', `new:${row.key}`)"
          >
            <span class="min-w-0 flex-1">
              <span class="flex flex-wrap items-center gap-x-1.5">
                <span class="text-[0.9375rem] leading-5 font-bold text-base-content-highlight first-letter:uppercase">
                  {{ row.name }}
                </span>
                <span
                  v-if="row.key === 'yearly'"
                  class="rounded-full bg-primary-400 px-1.5 text-[0.65rem] leading-4 font-bold text-base-1000"
                >
                  <span class="sr-only">, </span>{{ t('promotions.banner.lowestPerMonth') }}
                </span>
              </span>
              <span
                :class="row.key === 'yearly' ? 'font-semibold text-base-content-highlight' : 'text-base-content-hover'"
                class="block text-xs leading-4"
              >
                {{ row.note }}
              </span>
            </span>

            <del class="old-price relative text-[0.8125rem] whitespace-nowrap text-base-content-hover no-underline">
              <span class="sr-only">{{ t('promotions.banner.oldPrice') }} </span>{{ money(row.originalPrice!) }}
            </del>

            <span
              :class="row.key === 'yearly' ? 'bg-primary-700' : 'ring-[1.5px] ring-primary-500 ring-inset'"
              class="price min-w-22 rounded-lg px-1.5 py-2 text-center font-bold whitespace-nowrap text-base-content-highlight"
            >
              <span class="sr-only">{{ t('promotions.banner.newPrice') }} </span>{{ money(row.price) }}
              <span
                v-if="row.interval !== 'once'"
                class="text-[0.6875rem] font-medium"
              >
                /{{ t('pages.premium.landingPage.perMonth') }}
              </span>
            </span>
          </a>
        </li>
      </ul>

      <p class="mt-2 flex items-center justify-between gap-3 px-0.5 text-xs text-base-content-highlight">
        <span class="py-1.5">{{ t('promotions.banner.fullPriceAfter') }}</span>

        <NuxtLink
          v-if="compareLink"
          :to="localePath('/premium#pricing')"
          class="rounded-sm py-1.5 text-right font-semibold underline underline-offset-4 hover:hover-text-util focus-visible:focus-outline-util"
          rel="nofollow noopener noreferrer"
          @click="track('Banner Compare Click')"
        >
          {{ t('promotions.banner.comparePlans') }}
        </NuxtLink>
      </p>
    </div>
  </div>
</template>

<style scoped>
  .old-price::after {
    content: '';
    position: absolute;
    inset-inline: -2px;
    top: 52%;
    height: 1.5px;
    background: var(--color-red-400);
    transform-origin: left;
  }

  @media (prefers-reduced-motion: no-preference) {
    .is-seen .old-price::after {
      animation: strike 0.28s cubic-bezier(0.23, 1, 0.32, 1) calc(0.25s + var(--row) * 70ms) backwards;
    }

    .is-seen .price {
      animation: pop 0.42s cubic-bezier(0.23, 1, 0.32, 1) calc(0.38s + var(--row) * 70ms) backwards;
    }
  }

  @keyframes strike {
    from {
      transform: scaleX(0);
    }
  }

  @keyframes pop {
    35% {
      transform: scale(1.09);
    }
  }
</style>

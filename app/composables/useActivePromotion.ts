import type { Promotion, MonthDay } from '~~/config/promotions'
import type { BannerVersion } from './useBannerVersion'
import type { PremiumLandingVariation } from './useExperiments'
import { ghostOfferUrl, promotions } from '~~/config/promotions'
import { useStorage } from '@vueuse/core'
import { withQuery } from 'ufo'
import { getStorage } from './premiumSignIn'

/**
 * Promotion with dynamically generated year-specific ID
 */
interface PromotionWithId extends Promotion {
  /** Year-specific ID (e.g., 'black-friday-2025') */
  id: string
  /** End of the selected occurrence (UTC, last second of the end day) */
  endsAt: Date
}

/**
 * Check if a date falls within a month/day range (year-agnostic, UTC)
 */
function isWithinDateRange(current: Date, start: MonthDay, end: MonthDay): boolean {
  const currentMonth = current.getUTCMonth() + 1 // getUTCMonth() returns 0-11
  const currentDay = current.getUTCDate()

  // Create comparable numbers: MMDD format
  const currentValue = currentMonth * 100 + currentDay
  const startValue = start.month * 100 + start.day
  const endValue = end.month * 100 + end.day

  if (startValue <= endValue) {
    return currentValue >= startValue && currentValue <= endValue
  }

  return currentValue >= startValue || currentValue <= endValue
}

/**
 * Generate year-specific ID for a promotion
 */
function generatePromotionId(baseId: string, year: number): string {
  return `${baseId}-${year}`
}

/** The promotion active at `now` (UTC) with a year-specific ID, or null */
export function getActivePromotion(now: Date): PromotionWithId | null {
  const year = now.getUTCFullYear()
  const resolve = (date: Promotion['startDate']) => (typeof date === 'function' ? date(year) : date)

  const active = promotions.find((promo) => isWithinDateRange(now, resolve(promo.startDate), resolve(promo.endDate)))

  if (!active) return null

  const start = resolve(active.startDate)
  const end = resolve(active.endDate)
  const wraps = end.month * 100 + end.day < start.month * 100 + start.day
  // In the January part of a range that crosses New Year, the occurrence started last year
  const startYear = wraps && now.getUTCMonth() + 1 <= end.month ? year - 1 : year
  const endYear = wraps ? startYear + 1 : startYear

  return {
    ...active,
    id: generatePromotionId(active.baseId, startYear),
    endsAt: new Date(Date.UTC(endYear, end.month - 1, end.day, 23, 59, 59))
  }
}

/** When the sale price really ends: the next day may start a promotion that is at least as good */
export function getSaleEnd({ endsAt, discountPercent = 0 }: Pick<PromotionWithId, 'endsAt' | 'discountPercent'>): Date {
  const next = getActivePromotion(new Date(endsAt.getTime() + 1000))

  return next && (next.discountPercent ?? 0) >= discountPercent
    ? getSaleEnd({ endsAt: next.endsAt, discountPercent })
    : endsAt
}

/** Format a EUR price without trailing `.00` on whole amounts (e.g. 7 -> "7", 4.9 -> "4.90") */
export function formatPrice(amount: number, locale?: string): string {
  const formatted = Number.isInteger(amount) ? String(amount) : amount.toFixed(2)

  // Portuguese copy in i18n/locales/pt.json uses a dot decimal separator (matching origin/main)
  if (!locale || locale === 'pt' || locale.startsWith('pt-')) {
    return formatted
  }

  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value
  return decimal && decimal !== '.' ? formatted.replace('.', decimal) : formatted
}

function applyDiscount(amount: number, percent: number): number {
  const cents = Math.round(amount * 100)
  return (cents - Math.round((cents * percent) / 100)) / 100
}

/**
 * Composable to manage the currently active promotion
 * Handles promotion selection, dismissal state, and visibility logic
 * Promotions automatically recur every year
 */
export function useActivePromotion() {
  const { isPremium } = useUserData()
  const hydrated = useAuthHydrated()

  /**
   * Get the currently active promotion based on:
   * 1. Current date (month/day) is within promotion range
   * Returns the first matching promotion with a year-specific ID or null
   */
  const dayMs = 86_400_000
  const now = useSaleClock((time) => {
    const promo = getActivePromotion(new Date(time))
    if (!promo) return 60_000
    // Tick every second on the sale's last UTC day so banner expiry and timer stay in lockstep
    return Math.floor(time / dayMs) === Math.floor(getSaleEnd(promo).getTime() / dayMs) ? 1000 : 60_000
  })
  const utcDay = computed(() => Math.floor(now.value / dayMs))
  const activePromotion = computed(() => getActivePromotion(new Date(utcDay.value * dayMs)))

  /**
   * Session storage for dismissal state
   * Uses the year-specific ID to track dismissals (resets annually)
   */
  const dismissalState = computed(() => {
    if (!activePromotion.value) return null

    const key = `promotion-dismissed-${activePromotion.value.id}`
    const storage = getStorage('sessionStorage')
    if (storage) {
      return useStorage(key, false, storage, {
        writeDefaults: false,
        onError: () => {}
      })
    }

    return import.meta.client ? useState(key, () => false) : ref(false)
  })

  /**
   * Whether the promotional banner should be shown
   * True if there's an active promotion, user is not premium, and it hasn't been dismissed
   */
  const shouldShow = computed(() => {
    if (!activePromotion.value) return false
    if (!dismissalState.value) return false
    if (isPremium.value) return false

    return !dismissalState.value.value
  })

  /**
   * Dismiss the current promotion for this session
   */
  function dismiss() {
    if (dismissalState.value) {
      dismissalState.value.value = true
    }
  }

  /** Card subscriptions open the Ghost offer; SellApp one-time plans get the coupon when there is one */
  function checkoutUrl(plan: string, link: { url: string; category: string }): string {
    const promotion = activePromotion.value

    if (plan === 'monthly' || plan === 'yearly') {
      return promotion && link.category === 'creditCard' ? ghostOfferUrl(promotion.offers[plan]) : link.url
    }

    if (!promotion) return link.url

    const url = new URL(link.url)
    url.searchParams.set('coupon', promotion.sellAppCoupon)
    return url.href
  }

  function tagGhostUrl(
    url: string,
    utm: { utm_source: string; utm_medium: string; utm_campaign: string; utm_content: string }
  ): string {
    if (new URL(url).hostname !== 'www.refinedsoft.com') return url
    return withQuery(url, utm)
  }

  /**
   * Checkout link of a Premium page plan card. The Ghost shop stores the `utm_*` parameters on the paid subscription,
   * so they name the page version that sold it. Links to other shops stay as they are.
   */
  function planCardUrl(
    plan: string,
    link: { url: string; category: string },
    version: PremiumLandingVariation
  ): string {
    return tagGhostUrl(checkoutUrl(plan, link), {
      utm_source: 'premium-page',
      utm_medium: 'plan-card',
      utm_campaign: 'PremiumLandingV2',
      utm_content: version
    })
  }

  /** Sale banner checkout link: tags Ghost links with the active sale id and banner version, leaves other shops alone */
  function bannerUrl(plan: string, link: { url: string; category: string }, version: BannerVersion): string {
    const url = checkoutUrl(plan, link)
    const promotion = activePromotion.value
    if (!promotion) return url

    return tagGhostUrl(url, {
      utm_source: 'sale-banner',
      utm_medium: 'banner',
      utm_campaign: promotion.id,
      utm_content: version
    })
  }

  /** Previous sale banner link for a Ghost offer, tagged with the active sale id and `old` banner version */
  function bannerOfferUrl(
    promotion: { readonly id: string; readonly offers: { readonly monthly: string; readonly yearly: string } },
    plan: 'monthly' | 'yearly'
  ): string {
    return tagGhostUrl(ghostOfferUrl(promotion.offers[plan]), {
      utm_source: 'sale-banner',
      utm_medium: 'banner',
      utm_campaign: promotion.id,
      utm_content: 'old'
    })
  }

  /** Card prices of a plan, matching what the active promotion charges */
  function planPricing(
    regularPrice: number,
    options?: { listPrice?: number; checkoutPrice?: number; yearlyListPrice?: number }
  ) {
    // Prerendered HTML has the build date's prices, so the visitor's date applies only after hydration
    const percent = hydrated.value ? activePromotion.value?.discountPercent : undefined
    const regularCheckoutPrice = options?.checkoutPrice ?? regularPrice

    if (!percent) {
      return {
        price: regularPrice,
        checkoutPrice: regularCheckoutPrice,
        originalPrice: options?.listPrice
      }
    }

    if (options?.yearlyListPrice !== undefined) {
      const checkoutPrice = applyDiscount(options.yearlyListPrice, percent)
      return {
        price: Math.round(Math.round(checkoutPrice * 100) / 12) / 100,
        checkoutPrice,
        originalPrice: regularPrice
      }
    }

    return {
      price: applyDiscount(regularPrice, percent),
      checkoutPrice: applyDiscount(regularCheckoutPrice, percent),
      originalPrice: regularPrice
    }
  }

  return {
    /** The currently active promotion or null */
    activePromotion: readonly(activePromotion),

    /** Whether to show the promotional banner */
    shouldShow: readonly(shouldShow),

    /** Function to dismiss the current promotion */
    dismiss,
    checkoutUrl,
    planCardUrl,
    bannerUrl,
    bannerOfferUrl,
    planPricing,
    now: readonly(now)
  }
}

import { useLocalStorage } from '@vueuse/core'

// New Year 2026/27 split test against the previous banner.
// After 4 January 2027 delete this file, `PromotionalBannerOld.vue` and their uses.
export type BannerVersion = 'new' | 'old'

export const drawBannerVersion = (): BannerVersion => (Math.random() < 0.5 ? 'new' : 'old')

/** Which sale banner this browser gets. Client only */
export default function useBannerVersion() {
  const { activePromotion } = useActivePromotion()
  // Keeps the draw for this page load when the browser cannot store it
  const drawn = useState<BannerVersion>(
    'sale-banner-version',
    () => useLocalStorage<BannerVersion>('sale-banner-version', drawBannerVersion()).value
  )

  return computed<BannerVersion>(() => (activePromotion.value?.id === 'new-year-2026' ? drawn.value : 'new'))
}

import { useIntersectionObserver } from '@vueuse/core'
import type { BannerVersion } from '~/composables/useBannerVersion'

type MatomoWindow = Window & { _paq?: unknown[][] }

/** Matomo events of a sale banner, and whether at least half of it has been on screen */
export default function useBannerTracking(banner: Readonly<Ref<HTMLElement | null>>, version: BannerVersion) {
  const isSeen = ref(false)
  const hasSentView = useState('sale-banner-view-sent', () => false)

  function track(action: string, name: string = version) {
    // Matomo loads after the first interaction, which can be this very click, and then reads what was queued
    const matomoWindow = window as MatomoWindow
    ;(matomoWindow._paq ||= []).push(['trackEvent', 'Premium', action, name])
  }

  const { stop } = useIntersectionObserver(
    banner,
    (entries) => {
      if (!entries.some((entry) => entry.intersectionRatio >= 0.5)) return

      isSeen.value = true
      if (!hasSentView.value) track('Banner View')
      hasSentView.value = true
      stop()
    },
    { threshold: 0.5 }
  )

  return { isSeen, track }
}

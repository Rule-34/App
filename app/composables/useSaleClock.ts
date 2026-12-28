import { useEventListener, useIntervalFn } from '@vueuse/core'

const dayMs = 86_400_000

/** The time, refreshed every `interval` ms, right at UTC midnight, and when the tab wakes up */
export default function useSaleClock(interval: (now: number) => number = () => 60_000) {
  const now = ref(Date.now())
  const refresh = () => {
    now.value = Date.now()
  }

  useIntervalFn(refresh, () => Math.min(interval(now.value), dayMs - (now.value % dayMs)))

  if (import.meta.client) {
    useEventListener(document, 'visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh()
    })
    useEventListener(window, 'focus', refresh)
  }

  return now
}

import { useIntervalFn } from '@vueuse/core'

const dayMs = 86_400_000

/** The time, refreshed every `interval` ms and right at UTC midnight, when sales start and end */
export default function useSaleClock(interval: (now: number) => number = () => 60_000) {
  const now = ref(Date.now())

  useIntervalFn(
    () => (now.value = Date.now()),
    () => Math.min(interval(now.value), dayMs - (now.value % dayMs))
  )

  return now
}

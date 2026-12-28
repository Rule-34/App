<script lang="ts" setup>
  /** Time until the sale ends, counted in UTC days; a live timer on the last one */
  const props = defineProps<{ endsAt: Date }>()

  const { t } = useI18n()
  const { format, formatEnd } = useSaleFormat()

  const dayMs = 86_400_000
  const lastDayStart = computed(() => Math.floor(props.endsAt.getTime() / dayMs) * dayMs)
  const now = useSaleClock((time) => (time < lastDayStart.value ? 60_000 : 1000))
  const daysLeft = computed(() => Math.floor(props.endsAt.getTime() / dayMs) - Math.floor(now.value / dayMs))
  // The sale runs until the midnight that ends its last day, when the banner leaves
  const secondsLeft = computed(() => Math.max(0, Math.floor((lastDayStart.value + dayMs - now.value) / 1000)))

  const timer = computed(() => {
    const seconds = secondsLeft.value

    return [
      format(Math.floor(seconds / 3600), 'hour', 'long'),
      format(Math.floor(seconds / 60) % 60, 'minute'),
      format(seconds % 60, 'second')
    ]
  })
</script>

<template>
  <p
    v-if="daysLeft > 0"
    class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-base-content-highlight"
  >
    <span
      :class="daysLeft > 2 ? 'bg-primary-900' : 'bg-orange-800'"
      class="rounded-full px-3 py-0.5 font-bold"
    >
      {{
        t(
          'promotions.banner.daysLeft',
          {
            days: format(daysLeft, 'day', 'long')
              .map((part) => part.value)
              .join('')
          },
          daysLeft
        )
      }}
    </span>
    <span>{{ t('promotions.banner.endsOn', formatEnd(endsAt)) }}</span>
  </p>

  <div
    v-else
    class="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1"
    role="timer"
  >
    <span class="text-sm font-bold text-orange-300">{{ t('promotions.banner.lastDay') }}</span>

    <span class="flex gap-1.5">
      <span
        v-for="(parts, index) in timer"
        :key="index"
        class="rounded-md bg-orange-900 px-1.5 py-1 text-xs whitespace-nowrap text-orange-100"
      >
        <template
          v-for="part in parts"
          :key="part.type"
        >
          <b
            v-if="part.type === 'integer'"
            class="inline-block min-w-[2ch] text-right text-base font-extrabold text-base-content-highlight tabular-nums"
            >{{ part.value }}</b
          >
          <template v-else>{{ part.value }}</template>
        </template>
      </span>
    </span>
  </div>
</template>

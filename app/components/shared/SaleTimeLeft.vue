<script lang="ts" setup>
  /** Time until the sale ends, counted in UTC days; a live timer on the last one */
  const props = defineProps<{ endsAt: Date; now: number }>()

  const { t } = useI18n()
  const { format, formatEnd } = useSaleFormat()

  const dayMs = 86_400_000
  const lastDayStart = computed(() => Math.floor(props.endsAt.getTime() / dayMs) * dayMs)
  const daysLeft = computed(() => Math.floor(props.endsAt.getTime() / dayMs) - Math.floor(props.now / dayMs))
  // The sale runs until the midnight that ends its last day, when the banner leaves
  const secondsLeft = computed(() => Math.max(0, Math.floor((lastDayStart.value + dayMs - props.now) / 1000)))

  // Reserve each box's widest plural unit width (20 is plural in all 13 locales) so boxes never resize or re-wrap
  const widestUnits = computed(() => [format(20, 'hour', 'long'), format(20, 'minute'), format(20, 'second')])

  const timer = computed(() => {
    const seconds = secondsLeft.value
    const values = [
      format(Math.floor(seconds / 3600), 'hour', 'long'),
      format(Math.floor(seconds / 60) % 60, 'minute'),
      format(seconds % 60, 'second')
    ]

    return values.map((parts, index) => ({
      parts,
      widest: widestUnits.value[index]!
    }))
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
        v-for="(box, index) in timer"
        :key="index"
        class="inline-grid rounded-md bg-orange-900 px-1.5 py-1 text-xs whitespace-nowrap text-orange-100"
      >
        <span
          aria-hidden="true"
          class="invisible col-start-1 row-start-1 select-none"
        >
          <template
            v-for="part in box.widest"
            :key="part.type"
          >
            <b
              v-if="part.type === 'integer'"
              class="inline-block min-w-[2ch] text-right text-base font-extrabold tabular-nums"
              >{{ part.value }}</b
            >
            <template v-else>{{ part.value }}</template>
          </template>
        </span>

        <span class="col-start-1 row-start-1">
          <template
            v-for="part in box.parts"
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
    </span>
  </div>
</template>

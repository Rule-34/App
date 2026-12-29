/** Dates and time units of a sale in the visitor's language */
export default function useSaleFormat() {
  const { locale } = useI18n()
  // The English copy writes the day first ("3 January")
  const language = computed(() => (locale.value === 'en' ? 'en-GB' : locale.value))

  return {
    format: (value: number, unit: 'day' | 'hour' | 'minute' | 'second', unitDisplay: 'long' | 'short' = 'short') =>
      new Intl.NumberFormat(language.value, { style: 'unit', unit, unitDisplay }).formatToParts(value),

    /** In the visitor's own time zone */
    formatEnd: (date: Date) => ({
      date: new Intl.DateTimeFormat(language.value, { day: 'numeric', month: 'long' }).format(date),
      time: new Intl.DateTimeFormat(language.value, { hour: '2-digit', minute: '2-digit' }).format(date)
    })
  }
}

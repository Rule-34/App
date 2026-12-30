export default defineNuxtPlugin({
  parallel: true,
  setup() {
    const bucket = useCountryBucket()
    const resolved = useState<boolean>('country-bucket-resolved', () => false)

    if (resolved.value) {
      return
    }

    onNuxtReady(async () => {
      try {
        const response = await $fetch<{ bucket?: unknown }>('/api/country-bucket')
        if (response?.bucket === 'tier1' || response?.bucket === 'row') {
          bucket.value = response.bucket
        }
        resolved.value = true
      } catch {
        // Keep the default 'row' bucket when the first-party request cannot be reached.
      }
    })
  }
})

import { TIER1_COUNTRY_CODES, classifyCountryBucket, type CountryBucket } from '~~/config/country-bucket'

export { TIER1_COUNTRY_CODES, classifyCountryBucket, type CountryBucket }

let pendingBucketRequest: Promise<void> | null = null

export function useCountryBucket() {
  const isRuntimeServer = import.meta.server && !import.meta.prerender

  const bucket = useState<CountryBucket>('country-bucket', () => {
    if (isRuntimeServer) {
      const headers = useRequestHeaders(['cf-ipcountry'])
      return classifyCountryBucket(headers['cf-ipcountry'])
    }

    return 'row'
  })

  const resolved = useState<boolean>('country-bucket-resolved', () => isRuntimeServer)

  if (import.meta.client && !resolved.value && !pendingBucketRequest) {
    pendingBucketRequest = new Promise<void>((resolve) => {
      onNuxtReady(async () => {
        try {
          const response = await $fetch<{ bucket?: unknown }>('/api/country-bucket')
          if (response.bucket === 'tier1' || response.bucket === 'row') {
            bucket.value = response.bucket
          }
          resolved.value = true
        } catch {
          // Keep the default 'row' bucket if the first-party request fails.
        } finally {
          pendingBucketRequest = null
          resolve()
        }
      })
    })
  }

  return bucket
}

import { classifyCountryBucket, type CountryBucket } from '~~/config/country-bucket'

export function useCountryBucket() {
  const isRuntimeServer = import.meta.server && !import.meta.prerender

  const bucket = useState<CountryBucket>('country-bucket', () => {
    if (isRuntimeServer) {
      const headers = useRequestHeaders(['cf-ipcountry'])
      return classifyCountryBucket(headers['cf-ipcountry'])
    }

    return 'row'
  })

  useState<boolean>('country-bucket-resolved', () => isRuntimeServer)

  return bucket
}

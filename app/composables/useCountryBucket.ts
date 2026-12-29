export const TIER1_COUNTRY_CODES = ['US', 'GB', 'CA', 'AU', 'DE', 'NZ'] as const

const tier1CountryCodeSet: ReadonlySet<string> = new Set(TIER1_COUNTRY_CODES)

export type CountryBucket = 'tier1' | 'row'

export function classifyCountryBucket(countryCode?: string | null): CountryBucket {
  const normalized = countryCode?.trim().toUpperCase()

  return normalized && tier1CountryCodeSet.has(normalized) ? 'tier1' : 'row'
}

export function useCountryBucket() {
  return useState<CountryBucket>('country-bucket', () => {
    if (import.meta.server) {
      const headers = useRequestHeaders(['cf-ipcountry'])
      return classifyCountryBucket(headers['cf-ipcountry'])
    }

    return 'row'
  })
}

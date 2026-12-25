import type { BooruTypeObj } from '~/assets/lib/rule-34-shared-resources/src/util/BooruUtils'

export interface DomainConfig {
  options?: {
    HTTPScheme?: string
  } & Record<string, unknown>
}

export interface Domain {
  domain: string

  type: BooruTypeObj

  nsfw?: boolean

  config: DomainConfig | null

  isPremium: boolean
  isCustom: boolean
}

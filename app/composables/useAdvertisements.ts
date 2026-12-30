import randomWeightedChoice from 'random-weighted-choice'
import { withQuery } from 'ufo'
import { useCountryBucket, type CountryBucket } from './useCountryBucket'

/**
 * Sum of all weights must be 1.0
 */
export const popunderProviders = [
  /**
   * ExoClick
   * Pros:
   * Cons:
   */
  // {
  //   id: '',
  //   weight: 1,
  // },
  /**
   * Adsession
   * Pros:
   * Cons:
   */
  // {
  //   id: '/js/popunder.js?v=7',
  //   weight: 1,
  // },
  /**
   * HilltopAds
   * Pros: Good min payout (100) | Counts more impressions than others w/ same traffic?
   * Cons: Not fixed CPM (~1.6 avg, swings a lot)
   */
  {
    key: 'hilltop',
    label: 'HilltopAds',
    id: 'https://yellowishgather.com/c.D/9v6/bW2/5aleSRW/Qj9SNojrA/zWMxTuk_zvNoiJ0S2kMgDBMux_OXTCMU3Z',
    weight: 0.65
  },
  /**
   * Clickadu
   * Pros: Good CPM (~2.1)
   * Cons: Does not count visits well | Clears console
   */
  {
    key: 'clickadu',
    label: 'Clickadu',
    id: '/js/popunder2.js?v=10',
    weight: 0.1
  },
  /**
   * AdMaven
   * Pros: Good CPM (3.5)
   * Cons: Low Revenue (30) | Impression count lower than everybody else (less overall revenue) | Sometimes replaces current tab instead of opening in new tab | Possible malware: ads open requests to social media login
   */
  // {
  //   id: 'https://dpjf9a2rbjbvp.cloudfront.net/?afjpd=1255038',
  //   weight: 0.25
  // },
  /**
   * AdsCarat
   * Pros: Great CPM (2.5)
   * Cons: Low Revenue (25) | Does not count visits well | Reloads website once?
   */
  // {
  //   id: 'https://hp.scrannyplacebo.com/rMGqiS1acWcIq4LyI/oQRmJ',
  //   weight: 1
  // },
  /**
   * Profiton
   * Pros: Good CPM (~2.15) | Counts visits well
   * Cons: Observed abusive repeat popunders on mobile after nearly every click
   */
  {
    key: 'profiton',
    label: 'Profiton',
    id: 'https://pb.burnetsasgmt.com/rjrr1lrmhPVU/140809',
    weight: 0.1
  },
  /**
   * AdsTerra
   * Pros: Good CPM (~2.5)
   * Cons: Observed replacing current page instead of opening popunder, losing user results
   */
  {
    key: 'adsterra',
    label: 'AdsTerra',
    id: 'https://sufae.com/1/a2bb432972963284b6754dd20c826521',
    weight: 0.15
  }
] as const satisfies readonly { key: string; label: string; id: string; weight: number }[]

export type PopunderProvider = (typeof popunderProviders)[number]
export type PopunderProviderKey = PopunderProvider['key']

export const popunderProviderKeys = popunderProviders.map(({ key }) => key)
export const popunderProviderModes = ['random', ...popunderProviderKeys] as const
export type PopunderProviderMode = (typeof popunderProviderModes)[number]

export const popunderProviderChoices = popunderProviders.map(({ id, weight }) => ({ id, weight }))

export const pushAdProviders = [
  /**
   * PartnersHouse
   * Pros: Good min payout
   * Cons: Low CPM (~0.4)
   */
  // {
  //   key: 'partnershouse',
  //   label: 'PartnersHouse',
  //   id: 'https://hotbsizovu.today/process.js?id=1300335215&p1=sub1&p2=sub2&p3=sub3&p4=sub4',
  //   weight: 0.3
  // },
  /**
   * HilltopAds
   * Pros:
   * Cons: Low CPM (~1.96)
   */
  // {
  //   key: 'hilltop',
  //   label: 'HilltopAds',
  //   id: '\\/\\/ellipticaltrack.com\\/b\\/XeV.sad\\/GJlb0jYvWxcR\\/HewmG9ou\\/ZWUXlukZPMTJY_yMOQTBQe5VMsjVI\\/tuNbjOIh5MNDDpkryvMSwO',
  //   weight: 0.15
  // },
  /**
   * Clickadu
   * Pros:
   * Cons: Low CPM (~0.3)
   */
  // {
  //   key: 'clickadu',
  //   label: 'Clickadu',
  //   id: '/js/in_page_push_ads.js?v=1',
  //   weight: 0.2
  // },
  /**
   * AdsCarat
   * Pros:
   * Cons: Low CPM (~0.50)
   */
  // {
  //   key: 'adscarat',
  //   label: 'AdsCarat',
  //   id: '//jn.astelicbanes.com/sgC9H1j3tpX/121206',
  //   weight: 0.15
  // },
  /**
   * EvaDav
   * Pros: Fixed weekly pay
   * Cons: Low revenue
   */
  {
    key: 'evadav',
    label: 'EvaDav',
    id: 'https://udzpel.com/pw/waWQiOjExOTMwMzUsInNpZCI6MTQwNzY1NSwid2lkIjo2ODMzODcsInNyYyI6Mn0=eyJ.js',
    weight: 0.48
  },
  /**
   * AdMaven
   * Pros: Good CPM (~5.45)
   * Cons: Does not count visits well | Re-opens after closing
   */
  // {
  //   key: 'admaven',
  //   label: 'AdMaven',
  //   id: 'https://dpjf9a2rbjbvp.cloudfront.net/?afjpd=1255040',
  //   weight: 0.05
  // },
  /**
   * AdsTerra
   * Pros: Good revenue
   * Cons: Low CPM (~0.63)
   */
  {
    key: 'adsterra',
    label: 'AdsTerra',
    id: 'https://carwheelcn.com/14/4222908c1f4cbb803a92284f2608eed3',
    weight: 0.52
  }
] as const satisfies readonly { key: string; label: string; id: string; weight: number }[]

export type PushAdProvider = (typeof pushAdProviders)[number]
export type PushAdProviderKey = PushAdProvider['key']

export const pushAdProviderKeys = pushAdProviders.map(({ key }) => key)
export const pushAdProviderModes = ['random', ...pushAdProviderKeys] as const
export type PushAdProviderMode = (typeof pushAdProviderModes)[number]

const pushAdProviderChoices = pushAdProviders.map(({ id, weight }) => ({ id, weight }))

export function getPopunderProviderByKey(key: PopunderProviderKey): PopunderProvider {
  return popunderProviders.find((provider) => provider.key === key) ?? popunderProviders[0]!
}

export function parsePopunderProviderMode(value: unknown): PopunderProviderMode {
  return typeof value === 'string' && popunderProviderModes.includes(value as PopunderProviderMode)
    ? (value as PopunderProviderMode)
    : 'random'
}

export function getPushAdProviderByKey(key: PushAdProviderKey): PushAdProvider {
  return pushAdProviders.find((provider) => provider.key === key) ?? pushAdProviders[0]!
}

export function parsePushAdProviderMode(value: unknown): PushAdProviderMode {
  return typeof value === 'string' && pushAdProviderModes.includes(value as PushAdProviderMode)
    ? (value as PushAdProviderMode)
    : 'random'
}

export function selectRandomPopunderProviderScript() {
  return randomWeightedChoice(popunderProviderChoices)
}

export function selectRandomPushAdProviderScript() {
  return randomWeightedChoice(pushAdProviderChoices)
}

export default function () {
  const popunderScript = useState<string>('popunder-script', () => '')
  const pushScript = useState<string>('push-notification-script', () => '')

  // Load popunder ad if not already loaded
  if (!popunderScript.value) {
    popunderScript.value = selectRandomPopunderProviderScript()
  }

  // Load push notification ad if not already loaded
  if (!pushScript.value) {
    pushScript.value = selectRandomPushAdProviderScript()
  }

  // Load selected ads
  useHead({
    script: [
      {
        src: popunderScript.value,
        async: false,
        defer: true,

        // Fix for CORS issues - https://unhead.unjs.io/usage/composables/use-script#referrerpolicy-and-crossorigin
        crossorigin: 'anonymous'
      },
      {
        src: pushScript.value,
        async: false,
        defer: true,

        crossorigin: 'anonymous'
      }
    ]
  })
}

export type AffiliatePlacement = 'post_menu' | 'tag_page' | 'no_results' | 'other_sites'

export interface AiReferralPartner {
  readonly key: string
  readonly name: string
  readonly urlTemplate: string
  readonly payoutVerified: boolean
  readonly weights: Readonly<Record<CountryBucket, number>>
  readonly subidParam?: string
}

export interface SponsoredPartner {
  readonly key: string
  readonly name: string
  readonly descriptionKey: string
  readonly linkText: string
  readonly href: string
  readonly payoutVerified: boolean
  readonly subidParam?: string
}

export const aiReferralPartners: readonly AiReferralPartner[] = [
  /**
   * CrushOn AI
   * Verified USDT TRC20 payout; ready to add a Tier-1 crypto/wire partner in one config entry later.
   */
  {
    key: 'crushon',
    name: 'CrushOn AI',
    urlTemplate: 'https://crushon.ai/search?s={query}&ref=zdnmmzy&mist=1',
    payoutVerified: true,
    weights: { tier1: 1, row: 1 },
    subidParam: 'subid'
  },
  /**
   * SpicyChat
   * PayPal-only payout; excluded from live routing until verified crypto/bank-wire payouts are supported.
   */
  {
    key: 'spicychat',
    name: 'SpicyChat',
    urlTemplate:
      'https://spicychat.ai/?public_characters_alias%2Fsort%2Fnum_messages_24h%3Adesc[query]={query}&ref=ode2nzn',
    payoutVerified: false,
    weights: { tier1: 0, row: 0 },
    subidParam: 'subid'
  }
] as const

export const sponsoredPartners: readonly SponsoredPartner[] = [
  {
    key: 'crushon',
    name: 'CrushOn AI',
    descriptionKey: 'pages.otherSites.crushonAiText',
    linkText: 'crushon.ai',
    href: 'https://crushon.ai/?ref=zdnmmzy&mist=1',
    payoutVerified: true,
    subidParam: 'subid'
  }
] as const

type MatomoWindow = Window & { _paq?: unknown[][] }

export function getEligibleAiReferralPartners(
  bucket: CountryBucket,
  partners: readonly AiReferralPartner[] = aiReferralPartners
): AiReferralPartner[] {
  return partners.filter((partner) => {
    const weight = partner.weights[bucket]
    return partner.payoutVerified === true && Number.isFinite(weight) && weight > 0
  })
}

export function selectAiReferralPartner(
  bucket: CountryBucket,
  partners: readonly AiReferralPartner[] = aiReferralPartners
): AiReferralPartner | null {
  const eligible = getEligibleAiReferralPartners(bucket, partners)

  if (eligible.length === 0) {
    return null
  }

  if (eligible.length === 1) {
    return eligible[0]!
  }

  const selectedKey = randomWeightedChoice(
    eligible.map((partner) => ({
      id: partner.key,
      weight: partner.weights[bucket]
    }))
  )

  return eligible.find((partner) => partner.key === selectedKey) ?? eligible[0]!
}

export function getActiveSponsoredPartners(
  partners: readonly SponsoredPartner[] = sponsoredPartners
): SponsoredPartner[] {
  return partners.filter((partner) => partner.payoutVerified === true)
}

export function formatAiTagForQuery(tag: string): string {
  return tag.replaceAll('_', ' ').trim()
}

export function formatAiTagForDisplay(tag: string): string {
  const normalized = formatAiTagForQuery(tag)

  return normalized
    .split(/(\W+)/)
    .map((segment) => {
      if (!segment || /\W+/.test(segment)) {
        return segment
      }

      const lower = segment.toLowerCase()
      return lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join('')
}

export function appendAffiliateSubid(url: string, placement: AffiliatePlacement, subidParam?: string): string {
  if (!subidParam) {
    return url
  }

  return withQuery(url, { [subidParam]: placement })
}

export function buildAiReferralUrl(
  partner: Pick<AiReferralPartner, 'urlTemplate' | 'subidParam'>,
  query: string,
  placement: AffiliatePlacement
): string {
  const urlWithQuery = partner.urlTemplate.replace('{query}', encodeURIComponent(query))
  return appendAffiliateSubid(urlWithQuery, placement, partner.subidParam)
}

export function buildAffiliateClickEvent(
  partnerKey: string,
  placement: AffiliatePlacement,
  countryBucket: CountryBucket
): ['trackEvent', 'Affiliate', 'Click', string] {
  return ['trackEvent', 'Affiliate', 'Click', `${partnerKey}:${placement}:${countryBucket}`]
}

export function trackAffiliateClick(
  partnerKey: string,
  placement: AffiliatePlacement,
  countryBucket: CountryBucket
): void {
  if (typeof window === 'undefined') {
    return
  }

  const matomoWindow = window as MatomoWindow
  ;(matomoWindow._paq ||= []).push(buildAffiliateClickEvent(partnerKey, placement, countryBucket))
}

export function useChatWithAiReferral() {
  const countryBucket = useCountryBucket()
  const selectedPartner = useState<{ bucket: CountryBucket; key: string | null }>(
    'chat-with-ai-referral-partner',
    () => ({
      bucket: countryBucket.value,
      key: selectAiReferralPartner(countryBucket.value)?.key ?? null
    })
  )

  watch(countryBucket, (nextBucket) => {
    if (selectedPartner.value.bucket !== nextBucket) {
      selectedPartner.value = {
        bucket: nextBucket,
        key: selectAiReferralPartner(nextBucket)?.key ?? null
      }
    }
  })

  const partner = computed<AiReferralPartner | null>(() => {
    const eligible = getEligibleAiReferralPartners(countryBucket.value)

    if (selectedPartner.value.key) {
      const matched = eligible.find((entry) => entry.key === selectedPartner.value.key)
      if (matched) {
        return matched
      }
    }

    return eligible[0] ?? null
  })

  function buildReferralUrl(query: string, placement: AffiliatePlacement): string | null {
    if (!partner.value) {
      return null
    }

    return buildAiReferralUrl(partner.value, query, placement)
  }

  function trackClick(placement: AffiliatePlacement): void {
    if (!partner.value) {
      return
    }

    trackAffiliateClick(partner.value.key, placement, countryBucket.value)
  }

  return {
    countryBucket,
    partner,
    buildReferralUrl,
    trackClick
  }
}

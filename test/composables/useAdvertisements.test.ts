import { afterEach, describe, expect, it } from 'vitest'
import { TIER1_COUNTRY_CODES, classifyCountryBucket } from '../../config/country-bucket'
import {
  aiReferralPartners,
  appendAffiliateSubid,
  buildAffiliateClickEvent,
  buildAiReferralUrl,
  formatAiTagForDisplay,
  formatAiTagForQuery,
  getActiveSponsoredPartners,
  getEligibleAiReferralPartners,
  selectAiReferralPartner,
  trackAffiliateClick,
  type AffiliatePlacement,
  type AiReferralPartner
} from '../../app/composables/useAdvertisements'

describe('country bucketing', () => {
  it.each(TIER1_COUNTRY_CODES)('maps Tier-1 country %s to tier1 (case-insensitive)', (code) => {
    expect(classifyCountryBucket(code)).toBe('tier1')
    expect(classifyCountryBucket(code.toLowerCase())).toBe('tier1')
    expect(classifyCountryBucket(` ${code[0]?.toLowerCase()}${code[1]?.toUpperCase()} `)).toBe('tier1')
  })

  it.each(['ES', 'JP', 'BR', 'FR', 'RU', 'XX', 'T1', '', '   ', null, undefined])(
    'maps non-Tier-1 or missing header value %s to row',
    (code) => {
      expect(classifyCountryBucket(code)).toBe('row')
    }
  )
})

describe('AI referral partner payout gate and routing', () => {
  it('excludes SpicyChat as unverified with zero weight and serves CrushOn AI in both buckets', () => {
    const spicyChat = aiReferralPartners.find((partner) => partner.key === 'spicychat')
    const crushOn = aiReferralPartners.find((partner) => partner.key === 'crushon')

    expect(spicyChat).toMatchObject({
      payoutVerified: false,
      weights: { tier1: 0, row: 0 }
    })
    expect(crushOn).toMatchObject({
      payoutVerified: true,
      weights: { tier1: 1, row: 1 }
    })

    for (const bucket of ['tier1', 'row'] as const) {
      const eligible = getEligibleAiReferralPartners(bucket)
      expect(eligible.map((partner) => partner.key)).toEqual(['crushon'])
      expect(selectAiReferralPartner(bucket)?.key).toBe('crushon')
    }
  })

  it('never selects a partner with payoutVerified false even with positive weight', () => {
    const partners: AiReferralPartner[] = [
      {
        key: 'unverified-high-weight',
        name: 'Unverified Partner',
        urlTemplate: 'https://unverified.example/search?q={query}',
        payoutVerified: false,
        weights: { tier1: 100, row: 100 },
        subidParam: 'subid'
      },
      {
        key: 'verified-low-weight',
        name: 'Verified Partner',
        urlTemplate: 'https://verified.example/search?q={query}',
        payoutVerified: true,
        weights: { tier1: 0.1, row: 0.1 },
        subidParam: 'subid'
      }
    ]

    for (let i = 0; i < 20; i++) {
      expect(selectAiReferralPartner('tier1', partners)?.key).toBe('verified-low-weight')
      expect(selectAiReferralPartner('row', partners)?.key).toBe('verified-low-weight')
    }
  })

  it('never selects a partner with zero or negative weight in the active bucket', () => {
    const partners: AiReferralPartner[] = [
      {
        key: 'tier1-only',
        name: 'Tier 1 Only',
        urlTemplate: 'https://tier1.example/search?q={query}',
        payoutVerified: true,
        weights: { tier1: 1, row: 0 }
      },
      {
        key: 'row-only',
        name: 'ROW Only',
        urlTemplate: 'https://row.example/search?q={query}',
        payoutVerified: true,
        weights: { tier1: 0, row: 1 }
      },
      {
        key: 'negative-weight',
        name: 'Negative Weight',
        urlTemplate: 'https://neg.example/search?q={query}',
        payoutVerified: true,
        weights: { tier1: -5, row: -1 }
      }
    ]

    expect(selectAiReferralPartner('tier1', partners)?.key).toBe('tier1-only')
    expect(selectAiReferralPartner('row', partners)?.key).toBe('row-only')
  })

  it('returns null when no partners are eligible', () => {
    const unverifiedOnly: AiReferralPartner[] = [
      {
        key: 'unverified',
        name: 'Unverified',
        urlTemplate: 'https://unverified.example/?q={query}',
        payoutVerified: false,
        weights: { tier1: 1, row: 1 }
      }
    ]

    expect(selectAiReferralPartner('tier1', unverifiedOnly)).toBeNull()
    expect(selectAiReferralPartner('row', unverifiedOnly)).toBeNull()
  })
})

describe('SubID URL building and tag formatting', () => {
  it.each<AffiliatePlacement>(['post_menu', 'tag_page', 'no_results', 'other_sites'])(
    'appends subid=%s and encodes query safely',
    (placement) => {
      const crushOn = aiReferralPartners.find((partner) => partner.key === 'crushon')!
      const built = buildAiReferralUrl(crushOn, 'hair bun', placement)
      const parsed = new URL(built)

      expect(parsed.origin).toBe('https://crushon.ai')
      expect(parsed.pathname).toBe('/search')
      expect(parsed.searchParams.get('s')).toBe('hair bun')
      expect(parsed.searchParams.get('ref')).toBe('zdnmmzy')
      expect(parsed.searchParams.get('mist')).toBe('1')
      expect(parsed.searchParams.get('subid')).toBe(placement)
    }
  )

  it('leaves the URL unchanged when subidParam is omitted', () => {
    expect(appendAffiliateSubid('https://partner.example/?ref=abc', 'other_sites')).toBe(
      'https://partner.example/?ref=abc'
    )
  })

  it('formats booru tags for query and display and trims blank underscore-only tags', () => {
    expect(formatAiTagForQuery('hatsune_miku')).toBe('hatsune miku')
    expect(formatAiTagForDisplay('hatsune_miku')).toBe('Hatsune Miku')
    expect(formatAiTagForDisplay('2b_(nier:automata)')).toBe('2b (Nier:Automata)')
    expect(formatAiTagForQuery('_')).toBe('')
    expect(formatAiTagForQuery('___')).toBe('')
    expect(formatAiTagForDisplay('___')).toBe('')
  })
})

describe('Matomo affiliate click tracking', () => {
  const originalWindow = globalThis.window

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window')
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true
      })
    }
  })

  it('builds the expected Matomo event tuple', () => {
    expect(buildAffiliateClickEvent('crushon', 'post_menu', 'tier1')).toEqual([
      'trackEvent',
      'Affiliate',
      'Click',
      'crushon:post_menu:tier1'
    ])
    expect(buildAffiliateClickEvent('crushon', 'no_results', 'row')).toEqual([
      'trackEvent',
      'Affiliate',
      'Click',
      'crushon:no_results:row'
    ])
    expect(buildAffiliateClickEvent('crushon', 'other_sites', 'tier1')).toEqual([
      'trackEvent',
      'Affiliate',
      'Click',
      'crushon:other_sites:tier1'
    ])
  })

  it('initializes window._paq if absent and pushes affiliate click events', () => {
    const fakeWindow: { _paq?: unknown[][] } = {}
    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true
    })

    trackAffiliateClick('crushon', 'post_menu', 'tier1')
    trackAffiliateClick('crushon', 'no_results', 'row')

    expect(fakeWindow._paq).toEqual([
      ['trackEvent', 'Affiliate', 'Click', 'crushon:post_menu:tier1'],
      ['trackEvent', 'Affiliate', 'Click', 'crushon:no_results:row']
    ])
  })
})

describe('sponsored partners config', () => {
  it('returns CrushOn AI as an active payout-verified partner and disables both routing and card when payoutVerified is false', () => {
    expect(getActiveSponsoredPartners(aiReferralPartners).map((partner) => partner.key)).toEqual(['crushon'])

    const mixed: AiReferralPartner[] = [
      ...aiReferralPartners,
      {
        key: 'unverified-partner',
        name: 'Unverified',
        urlTemplate: 'https://unverified.example/search?q={query}',
        payoutVerified: false,
        weights: { tier1: 1, row: 1 },
        subidParam: 'subid',
        sponsored: {
          descriptionKey: 'pages.otherSites.crushonAiText',
          linkText: 'unverified.example',
          href: 'https://unverified.example'
        }
      }
    ]

    expect(getActiveSponsoredPartners(mixed).map((partner) => partner.key)).toEqual(['crushon'])
    expect(getEligibleAiReferralPartners('tier1', mixed).map((partner) => partner.key)).toEqual(['crushon'])
  })
})

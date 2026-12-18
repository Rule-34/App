export enum Platform {
  GUMROAD = 'Gumroad',
  PATREON = 'Patreon',
  SELLIX = 'Sellix',
  KOFI = 'Ko-Fi',
  SHOP = 'Ghost',
  SHOP2 = 'Shop2'
}

export const PLATFORM_URLS = {
  [Platform.GUMROAD]: 'https://app.gumroad.com/library?query=Rule+34+App',
  [Platform.PATREON]: 'https://www.patreon.com/r34app/membership',
  [Platform.SELLIX]: 'https://alejandroakbal.mysellix.io/customer/auth',
  [Platform.KOFI]: 'https://ko-fi.com/account',
  [Platform.SHOP]: 'https://shop.akbal.dev/how-to-get-premium-features/#/portal/account',
  [Platform.SHOP2]: 'https://www.refinedsoft.com/shop-premium-features-discord-role/#/portal/account'
} as const

const BILLING_SOURCE_PLATFORMS: Record<string, Platform | undefined> = {
  stripe_llc: Platform.SHOP2,
  stripe_old: Platform.SHOP,
  kofi: Platform.KOFI,
  patreon: Platform.PATREON,
  sellix: Platform.SELLIX,
  sellapp_llc: undefined,
  sellapp_old: undefined,
  manual: undefined
}

export function resolvePurchasePlatform(
  billingSource: string | null | undefined,
  license: string | null
): Platform | undefined {
  if (billingSource && Object.prototype.hasOwnProperty.call(BILLING_SOURCE_PLATFORMS, billingSource)) {
    return BILLING_SOURCE_PLATFORMS[billingSource]
  }

  return detectPlatform(license)
}

/**
 * Detects the platform based on the license key format
 */
export function detectPlatform(license: string | null): Platform | undefined {
  if (!license) {
    return undefined
  }

  switch (true) {
    case license.startsWith('PATREON-'):
      return Platform.PATREON

    case license.startsWith('SLX-'):
      return Platform.SELLIX

    case license.startsWith('KOFI-'):
      return Platform.KOFI

    case license.startsWith('GHOST-'):
    case license.startsWith('SHOP-'):
      return Platform.SHOP

    case license.startsWith('SHOP2-'):
      return Platform.SHOP2

    case license.length === 35:
      return Platform.GUMROAD

    default:
      return undefined
  }
}

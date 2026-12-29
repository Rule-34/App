/**
 * The Premium plans with their prices and checkout links, shared by the plan cards and the sale banner.
 * Takes the caller's `planPricing`, so that prices and the caller's sale state change together.
 */
export default function usePremiumPlans(planPricing: ReturnType<typeof useActivePromotion>['planPricing']) {
  const { t, locale } = useI18n()

  return computed(() => {
    const yearlyPricing = planPricing(4.97, {
      listPrice: 12.99,
      checkoutPrice: 59.64,
      yearlyListPrice: 59.99
    })

    return [
      {
        key: 'monthly',
        name: t('pages.premium.landingPage.planMonthlyName'),
        description: t('pages.premium.landingPage.planMonthlyDescription'),
        ...planPricing(7, {
          listPrice: 12.99
        }),
        interval: 'month',
        links: [
          {
            name: 'Credit Card',
            url: 'https://www.refinedsoft.com/shop-premium-features-discord-role/#/portal/signup/6881f5fb9c83c40001487e13/monthly',
            category: 'creditCard',
            cta: t('pages.premium.landingPage.subscribeWithCreditCard')
          },
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-monthly-crypto?payment_method=XMR',
            faviconDomain: 'https://sell.app',
            category: 'crypto',
            cta: t('pages.premium.landingPage.subscribeWithCrypto')
          }
        ]
      },
      {
        key: '30days',
        name: t('pages.premium.landingPage.plan30DaysName'),
        description: t('pages.premium.landingPage.oneTimePayment'),
        ...planPricing(12.99),
        interval: 'once',
        links: [
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-30-days-access',
            faviconDomain: 'https://sell.app',
            category: 'creditCard',
            cta: t('pages.premium.landingPage.payWithCreditCard')
          },
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-30-days-access?payment_method=XMR',
            faviconDomain: 'https://sell.app',
            category: 'crypto',
            cta: t('pages.premium.landingPage.payWithCrypto')
          }
        ]
      },
      {
        key: 'yearly',
        name: t('pages.premium.landingPage.planYearlyName'),
        description: t('pages.premium.landingPage.planYearlyDescription', {
          price: formatPrice(yearlyPricing.checkoutPrice, locale.value)
        }),
        ...yearlyPricing,
        interval: 'month',
        links: [
          {
            name: 'Credit Card',
            url: 'https://www.refinedsoft.com/shop-premium-features-discord-role/#/portal/signup/6881f5fb9c83c40001487e13/yearly',
            category: 'creditCard',
            cta: t('pages.premium.landingPage.subscribeWithCreditCard')
          },
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-yearly-crypto?payment_method=XMR',
            faviconDomain: 'https://sell.app',
            category: 'crypto',
            cta: t('pages.premium.landingPage.subscribeWithCrypto')
          }
        ]
      },
      {
        key: 'lifetime',
        name: t('pages.premium.landingPage.planLifetimeName'),
        description: t('pages.premium.landingPage.oneTimePayment'),
        ...planPricing(199.99, { listPrice: 699.99 }),
        interval: 'once',
        links: [
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-lifetime',
            faviconDomain: 'https://sell.app',
            category: 'creditCard',
            cta: t('pages.premium.landingPage.payWithCreditCard')
          },
          {
            name: 'SellApp',
            url: 'https://refinedsoft.sell.app/product/premium-lifetime?payment_method=XMR',
            faviconDomain: 'https://sell.app',
            category: 'crypto',
            cta: t('pages.premium.landingPage.payWithCrypto')
          }
        ]
      }
    ]
  })
}

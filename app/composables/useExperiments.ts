export type PremiumLandingVariation = 'original' | 'OfferFirst' | 'VisualFirst'

export default function () {
  const premiumLandingVariation = useState<PremiumLandingVariation>('premium-landing-variation', () => 'original')

  return {
    premiumLandingVariation
  }
}

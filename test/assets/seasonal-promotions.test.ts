import { describe, expect, it, vi } from 'vitest'
import { drawBannerVersion } from '../../app/composables/useBannerVersion'
import { getActivePromotion, getSaleEnd } from '../../app/composables/useActivePromotion'
import { promotions } from '../../config/promotions'

const at = (date: string | number) => getActivePromotion(new Date(date))

describe('seasonal promotion calendar', () => {
  it.each([
    ['2026-10-24T00:00:00Z', '2026-11-01T23:59:59Z', 'halloween', '🎃'],
    // Monday before Thanksgiving through Cyber Monday, which falls in December in 2030
    ['2026-11-23T00:00:00Z', '2026-11-30T23:59:59Z', 'black-friday', '🔥'],
    ['2030-11-25T00:00:00Z', '2030-12-02T23:59:59Z', 'black-friday', '🔥'],
    ['2026-12-15T00:00:00Z', '2026-12-26T23:59:59Z', 'christmas', '🎄'],
    ['2026-12-27T00:00:00Z', '2027-01-03T23:59:59Z', 'new-year', '🥳'], // crosses the year change
    ['2027-02-10T00:00:00Z', '2027-02-15T23:59:59Z', 'valentines', '💝'],
    ['2026-06-01T00:00:00Z', '2026-06-30T23:59:59Z', 'pride', '🏳️‍🌈']
  ])('%s to %s is %s', (start, end, baseId, emoji) => {
    for (const date of [start, end]) {
      // ID and countdown endpoint stay on the occurrence that started at `start`
      expect(at(date)).toMatchObject({ baseId, emoji, id: `${baseId}-${start.slice(0, 4)}`, endsAt: new Date(end) })
      expect(at(date)?.offers.monthly).toMatch(/^[0-9a-f]{24}$/)
      expect(at(date)?.offers.yearly).toMatch(/^[0-9a-f]{24}$/)
    }

    expect(at(Date.parse(start) - 1000)?.baseId).not.toBe(baseId)
    expect(at(Date.parse(end) + 1000)?.baseId).not.toBe(baseId)
  })

  it.each(['2026-03-15T12:00:00Z', '2026-09-30T12:00:00Z', '2026-12-01T00:00:00Z', '2026-12-14T23:59:59Z'])(
    '%s has no promotion',
    (date) => {
      expect(at(date)).toBeNull()
    }
  )

  // SellApp coupons are created by hand from this rule, so a new campaign must follow it
  it.each(promotions)('$baseId has the SellApp coupon named after it', ({ baseId, sellAppCoupon }) => {
    expect(sellAppCoupon).toBe(baseId.toUpperCase().replace(/[^A-Z0-9]/g, '-'))
  })

  it('switches coupon at UTC midnight and has none outside a window', () => {
    expect(at('2026-12-26T23:59:59Z')?.sellAppCoupon).toBe('CHRISTMAS')
    expect(at('2026-12-27T00:00:00Z')?.sellAppCoupon).toBe('NEW-YEAR')
    expect(at('2027-01-03T23:59:59Z')?.sellAppCoupon).toBe('NEW-YEAR')
    expect(at('2027-01-04T00:00:00Z')?.sellAppCoupon).toBeUndefined()
  })

  it.each([
    ['2026-12-20T12:00:00Z', '2027-01-03T23:59:59Z'], // New Year follows Christmas with the same discount
    ['2026-12-28T12:00:00Z', '2027-01-03T23:59:59Z'],
    ['2026-10-25T12:00:00Z', '2026-11-01T23:59:59Z'],
    ['2026-11-27T12:00:00Z', '2026-11-30T23:59:59Z']
  ])('on %s the sale price lasts until %s', (date, end) => {
    expect(getSaleEnd(at(date)!)).toEqual(new Date(end))
  })

  it('splits fresh browsers about evenly between the banner versions', () => {
    // Evenly spread random numbers, so the result does not depend on luck
    let draw = 0
    const random = vi.spyOn(Math, 'random').mockImplementation(() => draw++ / 1000)
    const versions = Array.from({ length: 1000 }, drawBannerVersion)
    random.mockRestore()

    expect(versions.filter((version) => version === 'new')).toHaveLength(500)
  })
})

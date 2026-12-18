import { describe, it, expect } from 'vitest'
import { formatElapsed, buildUpiLink, formatRupees } from './format'

describe('formatElapsed', () => {
  it('formats milliseconds as HH:MM:SS', () => {
    expect(formatElapsed(3_723_000)).toBe('01:02:03')
  })
  it('never goes negative', () => {
    expect(formatElapsed(-5000)).toBe('00:00:00')
  })
})

describe('buildUpiLink', () => {
  it('builds a upi://pay link with the amount in rupees', () => {
    expect(buildUpiLink('a@upi', 2360, 'R-1')).toBe('upi://pay?pa=a@upi&pn=SParking&am=23.60&cu=INR&tn=R-1')
  })
})

describe('formatRupees', () => {
  it('formats paise as rupees with two decimals', () => {
    expect(formatRupees(2360)).toBe('₹23.60')
  })
})

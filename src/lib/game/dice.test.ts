import { describe, expect, it } from 'vitest'
import { parseFormula, roll } from './dice'

/** rng that yields the given die faces for the given sides, in order. */
const faces = (...pairs: [number, number][]) => {
  const q = [...pairs]
  return () => {
    const [face, sides] = q.shift()!
    return (face - 1) / sides + 1e-9
  }
}

describe('dice', () => {
  it('parses formulas and rejects junk', () => {
    expect(parseFormula('d20+5')).toEqual({ groups: [{ count: 1, sides: 20, sign: 1 }], mod: 5 })
    expect(parseFormula('2d6 + 1d8 - 1')).toEqual({ groups: [{ count: 2, sides: 6, sign: 1 }, { count: 1, sides: 8, sign: 1 }], mod: -1 })
    expect(() => parseFormula('d20+abc')).toThrow('Не разбирам')
    expect(() => parseFormula('0d6')).toThrow()
  })

  it('adds dice and modifiers', () => {
    const r = roll('2d6+3', undefined, faces([4, 6], [5, 6]))
    expect(r.total).toBe(12)
    expect(r.text).toBe('12 (d6: 4+5 +3)')
    expect(r.crit).toBe(false)
  })

  it('keeps the higher d20 with advantage and the lower with disadvantage', () => {
    expect(roll('d20+1', 'adv', faces([16, 20], [9, 20])).text).toBe('17 (d20: 16 и 9 → 16 +1)')
    expect(roll('d20+1', 'dis', faces([16, 20], [9, 20])).total).toBe(10)
  })

  it('crits on a natural 20, and on two equal d20s with advantage (house rule), but not two 1s', () => {
    expect(roll('d20+5', undefined, faces([20, 20])).crit).toBe(true)
    const twins = roll('d20+5', 'adv', faces([12, 20], [12, 20]))
    expect(twins.crit).toBe(true)
    expect(twins.text).toContain('КРИТИЧНО')
    const ones = roll('d20+5', 'dis', faces([1, 20], [1, 20]))
    expect(ones.crit).toBe(false)
    expect(ones.fumble).toBe(true)
  })
})

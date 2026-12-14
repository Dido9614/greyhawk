/**
 * Dice for the table: "d20+5", "2d6+3", "1d8+1d6-1", with advantage or disadvantage on d20 rolls.
 * Crits follow the house rules: a natural 20, or two equal d20s when rolling with advantage/disadvantage
 * (except two 1s).
 */

export type Mode = 'adv' | 'dis' | undefined

export interface DiceGroup {
  count: number
  sides: number
  sign: 1 | -1
}

export interface RollResult {
  formula: string
  mode: Mode
  total: number
  /** Every die rolled, per group; for an advantage d20 both dice are listed and `kept` says which counts. */
  groups: { sides: number; sign: 1 | -1; rolls: number[]; kept: number[] }[]
  mod: number
  crit: boolean
  fumble: boolean
  text: string
}

const TERM = /([+-]?)\s*(\d*)d(\d+)|([+-]?)\s*(\d+)/gi

export function parseFormula(formula: string): { groups: DiceGroup[]; mod: number } {
  const f = formula.replace(/\s+/g, '').toLowerCase()
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(f)) throw new Error(`Не разбирам „${formula}“. Пример: d20+5 или 2d6+3.`)
  const groups: DiceGroup[] = []
  let mod = 0
  for (const m of f.matchAll(TERM)) {
    if (m[3]) {
      const count = m[2] ? Number(m[2]) : 1
      const sides = Number(m[3])
      if (count < 1 || count > 100 || sides < 2 || sides > 1000) throw new Error(`Странен зар: ${m[0]}`)
      groups.push({ count, sides, sign: m[1] === '-' ? -1 : 1 })
    } else if (m[5]) {
      mod += (m[4] === '-' ? -1 : 1) * Number(m[5])
    }
  }
  return { groups, mod }
}

export function secureRandom(): number {
  const a = new Uint32Array(1)
  crypto.getRandomValues(a)
  return a[0] / 2 ** 32
}

/**
 * Rolls a formula. Only attack rolls can be critical (a natural 20, or the table's rule of two equal d20s);
 * for checks and saves a natural 20 is just shown as such.
 */
export function roll(formula: string, mode?: Mode, rng: () => number = secureRandom, attack = true): RollResult {
  const { groups, mod } = parseFormula(formula)
  const die = (s: number) => 1 + Math.floor(rng() * s)
  let crit = false
  let nat20 = false
  let fumble = false
  const out: RollResult['groups'] = []
  let total = mod
  let firstD20 = true
  for (const g of groups) {
    const rolls: number[] = []
    const kept: number[] = []
    for (let i = 0; i < g.count; i++) {
      if (g.sides === 20 && g.count === 1 && firstD20 && mode) {
        const a = die(20),
          b = die(20)
        rolls.push(a, b)
        const k = mode === 'adv' ? Math.max(a, b) : Math.min(a, b)
        kept.push(k)
        if (a === b && a !== 1) crit = true // house rule
        if (k === 20) crit = true
        if (k === 1) fumble = true
      } else {
        const r = die(g.sides)
        rolls.push(r)
        kept.push(r)
        if (g.sides === 20 && g.count === 1 && firstD20) {
          if (r === 20) crit = true
          if (r === 1) fumble = true
        }
      }
    }
    if (g.sides === 20) firstD20 = false
    total += g.sign * kept.reduce((s, v) => s + v, 0)
    out.push({ sides: g.sides, sign: g.sign, rolls, kept })
  }
  const parts = out.map((g) => {
    const shown = g.rolls.length > g.kept.length ? `${g.rolls.join(' и ')} → ${g.kept.join('+')}` : g.rolls.join('+')
    return `${g.sign < 0 ? '−' : ''}d${g.sides}: ${shown}`
  })
  const modText = mod ? (mod > 0 ? ` +${mod}` : ` −${-mod}`) : ''
  if (!attack && crit) {
    crit = false
    nat20 = out.some((g) => g.sides === 20 && g.kept.includes(20))
  }
  const tag = crit ? ' · КРИТИЧНО!' : nat20 ? ' · естествено 20' : fumble ? ' · естествено 1' : ''
  return { formula, mode, total, groups: out, mod, crit, fumble, text: `${total} (${parts.join(', ')}${modText})${tag}` }
}

export function modeLabel(mode: Mode): string {
  return mode === 'adv' ? 'с предимство' : mode === 'dis' ? 'с неизгода' : ''
}

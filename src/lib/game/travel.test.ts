import { describe, expect, it } from 'vitest'
import { parseNote } from '../vault/parse'
import { MemorySource } from '../vault/source'
import { Vault } from '../vault/vault'
import srdNotes from './fixture-srd.json'
import { applyChanges } from '../claude/apply'
import { deathSave, emptyGame, levelProgress, damageHero, conditionNames, parseGame, serializeGame } from './state'
import { findSpell, spellInfo, srdRefs } from './srd'
import { downtimeNote, parseTables, pick, regionFor, resolveEntry, travelDay } from './travel'

const TABLE = `# Регионални срещи

## Времето
- Ясно и горещо. [лято]
- Сняг до глезените. [зима] {2}

## Регион: Пътят Хомлет–Нулб
Места: Пътят към Нулб, Road to Nulb
- Засада: 1d4+2 {{Bandit|бандити}} и {{Bandit Captain|капитан}}. {3}
- 2d4 {{Stirge|стирги}} от пещера. [нощ]
- Поклонник търси придружители. [ден]
- RE 90
`
const seq = (...v: number[]) => {
  let i = 0
  return () => v[i++ % v.length]
}

describe('travel tables', () => {
  const t = parseTables(parseNote('0. DM/Таблици/Регионални срещи.md', TABLE))
  it('reads regions, tags and weights', () => {
    expect(t.weather).toHaveLength(2)
    expect(t.regions[0].places).toEqual(['Пътят към Нулб', 'Road to Nulb'])
    expect(t.regions[0].entries[0]).toMatchObject({ weight: 3, tags: [] })
    expect(t.regions[0].entries[1].tags).toEqual(['нощ'])
    expect(regionFor(t, 'road to nulb')?.name).toBe('Пътят Хомлет–Нулб')
  })
  it('keeps to the time of day and season and skips cross-references', () => {
    const r = t.regions[0]
    for (let i = 0; i < 30; i++) {
      const e = pick(r.entries, { time: 'ден', season: 'лято' })!
      expect(e.text).not.toMatch(/стирги|RE 90/)
    }
    expect(pick(t.weather, { season: 'зима' })!.text).toMatch(/Сняг/)
  })
  it('rolls dice and names statblocks', () => {
    const r = resolveEntry('Засада: 1d4+2 {{Bandit|бандити}}.', () => 0.5)
    expect(r.text).toBe('Засада: 1d4+2 [5] бандити (Bandit).')
    expect(r.stats).toEqual(['Bandit'])
  })
  it('a day of travel checks for encounters by day and by night', () => {
    const d = travelDay(t, t.regions[0], 'лято', seq(0, 0.99, 0.1, 0.1, 0.1, 0.1))
    expect(d.weather).toMatch(/горещо/)
    expect(d.day.hit).toBe(true)
    expect(d.night.hit).toBe(false)
  })
})

describe('death saves, levels, concentration, conditions', () => {
  it('counts death saves and stabilises or revives', () => {
    const g = emptyGame()
    g.hero.hp = 0
    deathSave(g, 12)
    deathSave(g, 1)
    expect(g.hero.death).toEqual({ s: 1, f: 2 })
    deathSave(g, 20)
    expect(g.hero.hp).toBe(1)
    expect(g.hero.death).toBeUndefined()
    g.hero.hp = 0
    for (const r of [10, 11, 15]) deathSave(g, r)
    expect(g.hero.conditions).toContain('стабилизиран')
    damageHero(g, 3)
    expect(g.hero.death!.f).toBe(1)
  })
  it('shows progress to the next level', () => {
    const g = emptyGame()
    g.hero.level = 3
    g.hero.xp = 2900
    expect(levelProgress(g.hero)).toMatchObject({ level: 3, next: 2700, ready: true })
  })
  it('asks for a concentration save when the concentrating hero is hurt', () => {
    const g = emptyGame()
    g.hero.hp = 20
    g.hero.maxHp = 20
    g.hero.concentration = 'Bless'
    g.hero.saves = { ИЗД: 3 }
    applyChanges(g, { hero: { hp: 4 } })
    expect(g.roll).toMatchObject({ formula: 'd20+3' })
    expect(g.roll!.label).toMatch(/DC 10/)
    applyChanges(g, { hero: { concentration: null } })
    expect(g.hero.concentration).toBeUndefined()
  })
  it('recognises conditions in Bulgarian and sends their SRD rules', async () => {
    expect(conditionNames('сграбчен, отровен')).toEqual(['Grappled', 'Poisoned'])
    const vault = await Vault.load(new MemorySource('v', new Map(Object.entries(srdNotes as Record<string, string>))))
    const g = emptyGame()
    g.hero.conditions = ['сграбчен']
    const r = srdRefs(g, vault)
    expect(r.find((x) => x.title === 'Състояние: Grappled')?.text).toMatch(/Speed 0/)
  })
  it('reads a spell note: cantrip dice grow with level', async () => {
    const vault = await Vault.load(new MemorySource('v', new Map(Object.entries(srdNotes as Record<string, string>))))
    expect(spellInfo(vault, findSpell(vault, 'Fire Bolt')!, 5)).toMatchObject({ attack: true, dmg: '2d10', dmgType: 'Fire' })
    expect(spellInfo(vault, findSpell(vault, 'Magic Missile')!)).toMatchObject({ attack: false, dmg: '1d4+1' })
  })
  it('keeps downtime and travel in the save', () => {
    const g = emptyGame()
    applyChanges(g, { downtime: { mop: 3, days: 2, training: { name: 'Дворфски', done: 4, total: 10 } }, travel: { on: true, day: 2, dest: 'Нулб' } })
    const back = parseGame(serializeGame(g))
    expect(back.downtime).toEqual({ mop: 3, days: 2, training: { name: 'Дворфски', done: 4, total: 10 } })
    expect(back.travel).toMatchObject({ on: true, day: 2, dest: 'Нулб' })
  })
  it('finds the training kinds in a downtime note', async () => {
    const v = await Vault.load(new MemorySource('v', new Map([['x/Система за Downtime.md', '# 📚 Обучения\n\n## ⚔️ Бойно обучение\nx\n## ✨ Магия\ny\n# 👑 Награди\n## Друго']])))
    expect(downtimeNote(v)?.kinds).toEqual(['Бойно обучение', 'Магия'])
  })
})

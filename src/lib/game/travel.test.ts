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

import { replaceTurn, parseStory as ps, appendTurn as at } from '../claude/story'
import { addDays as ad, dateText as dt, markClues as mc, moons as mo, parseClues as pc, parseGhDate as pg, spellArea as sa, tokensInArea as tia, xpOf as xo, difficulty as dif, awardXp as ax, factionList as fl, findFaction as ff, portraitOf as po } from './extras'
describe('story edits, calendar, clues, areas, XP, factions, portraits', () => {
  it('edits one turn and keeps the others', () => {
    let md = at('', { actor: 'Б', player: 'а', dm: 'Едно.', scene: 'Кей', events: ['HP 3 → 2'] }).text
    md = at(md, { actor: 'Б', player: 'б', dm: 'Две.' }).text
    const out = replaceTurn(md, 1, { dm: 'Едно, поправено.' })
    const t = ps(out)
    expect(t.map((x) => x.dm)).toEqual(['Едно, поправено.', 'Две.'])
    expect(t[0]).toMatchObject({ scene: 'Кей', events: ['HP 3 → 2'], player: 'а' })
  })
  it('counts the Greyhawk calendar and its moons', () => {
    const d = pg('4 Growfest 576')!
    expect(dt(d)).toBe('4 Growfest (празник), 576 CY')
    expect(mo(d).celene).toBe('пълна')
    expect(mo(pg('11 Readying 576')!).luna).toBe('пълна')
    expect(mo(pg('25 Readying 576')!).luna).toBe('нова')
    expect(mo(pg('4 Richfest')!)).toEqual({ luna: 'пълна', celene: 'пълна' })
    expect(dt(ad(pg('28 Sunsebb 576')!, 1))).toBe('1 Needfest (празник), 577 CY')
  })
  it('ticks clues in the solo note', () => {
    const solo = '# С\n\n## Тайни и улики\n- [ ] Вериса работи за Учителя в Нулб.\n- [x] Пленникът е от Хомлет.\n- [ ] Ключът е в кладенеца.\n\n## Друго\n- [ ] Учителя няма тук\n'
    expect(pc(solo).map((c) => c.done)).toEqual([false, true, false])
    const r = mc(solo, ['работи за Учителя'])
    expect(r.marked).toEqual(['Вериса работи за Учителя в Нулб.'])
    expect(r.text).toMatch(/\[x\] Вериса/)
    expect(r.text).toMatch(/## Друго\n- \[ \] Учителя няма тук/)
  })
  it('reads spell areas and finds who is inside', () => {
    expect(sa('each creature in a 20-foot-radius Sphere centered')).toMatchObject({ shape: 'circle', size: 20 })
    expect(sa('in a 15-foot Cone')).toMatchObject({ shape: 'cone', size: 15 })
    expect(sa('Each creature in a 15-foot [[Cone]] makes')).toMatchObject({ shape: 'cone', size: 15 })
    expect(sa('a 20-foot-radius [[Sphere|sphere]]')).toMatchObject({ shape: 'circle', size: 20 })
    expect(sa('A Line 100 feet long and 5 feet wide')).toMatchObject({ shape: 'line', size: 100 })
    const tok = (id: string, x: number, y: number) => ({ id, name: id, kind: 'foe' as const, x, y, size: 1, hp: 5, maxHp: 5, speed: 30, moved: 0, cond: '' })
    const area = { id: 'a', shape: 'circle' as const, size: 10, cx: 5, cy: 5, angle: 0, label: '' }
    expect(tia(area, [tok('in', 5, 5), tok('edge', 6, 6), tok('out', 9, 9)]).map((t) => t.id)).toEqual(['in', 'edge'])
  })
  it('gives XP for fallen foes once and rates the fight', async () => {
    const vault = await Vault.load(new MemorySource('v', new Map(Object.entries(srdNotes as Record<string, string>))))
    const bandit = [...vault.notes.values()].find((n) => n.name === 'Bandit')!.path
    expect(xo(vault, bandit)).toBe(25)
    const g = emptyGame()
    g.hero.xp = 100
    g.battle.tokens.push({ id: 'r1', name: 'Р1', kind: 'foe', x: 0, y: 0, size: 1, hp: 11, maxHp: 11, speed: 30, moved: 0, cond: '', stat: bandit }, { id: 'r2', name: 'Р2', kind: 'foe', x: 1, y: 0, size: 1, hp: 0, maxHp: 11, speed: 30, moved: 0, cond: '', stat: bandit })
    expect(dif(g, vault, 3)).toMatchObject({ xp: 25, low: 150, label: 'лесна' })
    expect(ax(g, vault)).toEqual({ xp: 25, names: ['Р2'] })
    expect(ax(g, vault).xp).toBe(0)
    expect(g.hero.xp).toBe(125)
  })
  it('lists factions from the faction notes and finds portraits', async () => {
    const v = await Vault.load(new MemorySource('v', new Map<string, string | Blob>([
      ['2. Предания/Гилдии и фракции/Гилдии.md', '## Политика на гилдиите\nx\n## Гилдия на крадците\ny\n## Градската стража\nz'],
      ['2. Предания/Гилдии и фракции/Орденът на Кларет.md', '# Орденът на Кларет\n## Рангове\n'],
      ['4. Персонажи/Иселда.md', 'Текст\n\n![[iselda.webp|200]]'],
      ['_Система/Assets/iselda.webp', new Blob(['x'])],
    ])))
    const list = fl(v)
    expect(list.map((f) => f.name)).toEqual(['Гилдия на крадците', 'Градската стража', 'Орденът на Кларет'])
    expect(ff(list, 'гилдията на крадците')?.heading ?? ff(list, 'крадците')?.heading).toBe('Гилдия на крадците')
    expect(po(v, '4. Персонажи/Иселда.md')).toBe('_Система/Assets/iselda.webp')
  })
  it('the DM moves time, sets factions', () => {
    const g = emptyGame()
    applyChanges(g, { time: { date: '1 Planting 576' } })
    applyChanges(g, { time: { days: 3 }, factions: { 'Гилдия на крадците': { rep: -1, why: 'издаде човек' } } })
    expect(dt(g.date!)).toBe('4 Planting, 576 CY')
    expect(g.factions!['Гилдия на крадците']).toMatchObject({ rep: -1 })
    expect(parseGame(serializeGame(g)).date).toEqual(g.date)
  })
})
describe('real SRD spell with linked words', () => {
  it('Burning Hands: cone, Dexterity save, 3d6 Fire', async () => {
    const vault = await Vault.load(new MemorySource('v', new Map(Object.entries(srdNotes as Record<string, string>))))
    const p = findSpell(vault, 'Burning Hands')!
    expect(spellInfo(vault, p)).toMatchObject({ save: 'ЛОВ', dmg: '3d6', dmgType: 'Fire' })
    expect(sa(vault.notes.get(p)!.body)).toMatchObject({ shape: 'cone', size: 15 })
  })
})
import { groupSessions } from '../claude/story'
describe('sessions in the story', () => {
  const t = (n: number, when: string) => ({ n, when, player: '', dm: '', actor: '', events: [] })
  it('splits by recorded session ends, else by day', () => {
    const turns = [t(1, '14 декември 2026 г. в 19:00'), t(2, '14 декември 2026 г. в 19:30'), t(3, '15 декември 2026 г. в 11:00'), t(4, '15 декември 2026 г. в 11:20')]
    expect(groupSessions(turns).map((g) => g.turns.map((x) => x.n))).toEqual([[1, 2], [3, 4]])
    expect(groupSessions(turns, [1]).map((g) => g.turns.map((x) => x.n))).toEqual([[1], [2], [3, 4]])
    expect(groupSessions(turns, [3]).map((g) => g.turns.map((x) => x.n))).toEqual([[1, 2, 3], [4]])
    expect(groupSessions(turns)[0].day).toBe('14 декември 2026')
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { applyChanges } from '../claude/apply'
import { buildPromptParts } from '../claude/prompt'
import { MemorySource } from '../vault/source'
import { Vault } from '../vault/vault'
import { parseDdb, importHero } from '../ddb/import'
import fixture from '../ddb/fixture-balmond.json'
import { addCompanion, emptyGame, parseGame, rest, serializeGame, setMap } from './state'
import { attacksOf, compactStat, findCreature, findItem, linkNotes, srdRefs } from './srd'

// Real SRD 5.2 (CC-BY-4.0) notes as they are in the vault under _Система/Assets/SRD.
import srdNotes from './fixture-srd.json'
let vault: Vault
const has = true
beforeAll(async () => {
  vault = await Vault.load(new MemorySource('v', new Map(Object.entries(srdNotes as Record<string, string>))))
})

describe('SRD links', () => {
  it('finds items and statblocks by their English names', () => {
    if (!has) return
    expect(findItem(vault, 'Scimitar')).toMatch(/Weapons\/Martial Melee\/Scimitar\.md$/)
    expect(findItem(vault, 'Studded Leather')).toMatch(/Studded Leather Armor\.md$/)
    expect(findItem(vault, 'potion of healing')).toMatch(/Potion of Healing\.md$/)
    expect(findCreature(vault, 'Bandit')).toMatch(/Monster Manual\/Bandit\.md$/)
    expect(findItem(vault, 'Bandit')).toBeUndefined()
  })

  it('computes Balmond’s attacks from his sheet and the weapon notes', () => {
    if (!has) return
    const g = emptyGame()
    importHero(g, parseDdb(fixture))
    linkNotes(g, vault)
    const a = attacksOf(g.hero, vault)
    const sc = a.find((x) => x.name === 'Scimitar')!
    // DEX 16 (+3, finesse), proficiency +2, Dueling +2 on one-handed melee.
    expect(g.hero.scores!['ЛОВ']).toBeGreaterThan(0)
    const dex = Math.floor((g.hero.scores!['ЛОВ'] - 10) / 2)
    const str = Math.floor((g.hero.scores!['СИЛ'] - 10) / 2)
    const m = Math.max(dex, str)
    expect(sc.hit).toBe(m + 2)
    expect(sc.dmg).toBe(`1d6+${m + 2} Slashing`)
    expect(sc.note).toMatch(/Nick/)
    // Both blades in hand: no Dueling.
    for (const it of g.hero.inventory) it.equipped = true
    expect(attacksOf(g.hero, vault).find((x) => x.name === 'Scimitar')!.dmg).toBe(`1d6+${m} Slashing`)
    for (const it of g.hero.inventory) if (it.name !== 'Scimitar' && it.name !== 'Studded Leather') delete it.equipped
    expect(g.hero.skills!['Атлетика']).toBe(str + 2)
    expect(g.hero.saves!['СИЛ']).toBe(str + 2)
    expect(g.hero.money.gp).toBe(61)
  })

  it('gives the DM the statblock and the mastery rule, and fills HP from the statblock', () => {
    if (!has) return
    const g = emptyGame()
    importHero(g, parseDdb(fixture))
    g.battle.tokens.push({ id: 'b', name: 'Балмонд', kind: 'pc', x: 2, y: 2, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' })
    applyChanges(g, { add: [{ id: 'r1', name: 'Разбойник', stat: 'Bandit', x: 4, y: 2 }], gain: [{ name: 'Potion of Healing', qty: 2 }], money: { gp: -11 } })
    expect(linkNotes(g, vault)).toEqual([])
    const t = g.battle.tokens.find((k) => k.id === 'r1')!
    expect(t.maxHp).toBe(11)
    expect(t.initBonus).toBe(1)
    expect(g.hero.money.gp).toBe(50)
    expect(g.hero.inventory.find((i) => i.name === 'Potion of Healing')).toMatchObject({ qty: 2 })
    const refs = srdRefs(g, vault)
    const stat = refs.find((r) => r.title.startsWith('Статблок: Bandit'))!
    expect(stat.text).toMatch(/AC\*\* 12|AC 12/)
    expect(stat.text).toMatch(/Scimitar\..*\+3/)
    expect(stat.text).not.toMatch(/Infobox|\[ \]|\| - \|/)
    expect(refs.some((r) => /Майсторство на оръжие: Nick/.test(r.title))).toBe(true)
    expect(refs.find((r) => r.title.startsWith('Снаряжение'))?.text).toMatch(/Potion of Healing: .*2d4 \+ 2/)
    const p = buildPromptParts({ game: g, notes: [], journalTail: '', action: 'x', includeSecrets: false, refs }).user
    expect(p).toMatch(/## Статблок: Bandit/)
    expect(p).toMatch(/Пари: 50 GP/)
  })

  it('warns about a statblock that is not in the vault', () => {
    if (!has) return
    const g = emptyGame()
    applyChanges(g, { add: [{ id: 'x', name: 'Нещо', stat: 'Tarrasque Junior' }] })
    expect(linkNotes(g, vault)).toEqual(['Няма статблок „Tarrasque Junior“ в трезора'])
  })

  it('keeps a compact statblock without layout tables', () => {
    if (!has) return
    const s = compactStat(vault, findCreature(vault, 'Guard')!)
    expect(s.length).toBeLessThan(900)
    expect(s).toMatch(/STR \d+/)
  })
})

describe('party, bonds, rest and maps', () => {
  it('rolls initiative for companions when the DM starts a fight', () => {
    const g = emptyGame()
    g.battle.tokens.push({ id: 'b', name: 'Балмонд', kind: 'pc', x: 2, y: 2, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' })
    addCompanion(g, { name: 'Иселда', role: '', hp: 12, maxHp: 12, ac: 12 })
    applyChanges(g, { add: [{ id: 'g1', name: 'Гоблин', x: 6, y: 2 }], init: { b: 15, g1: 12 }, turn: 'b' })
    expect(typeof g.battle.tokens.find((t) => t.name === 'Иселда')!.init).toBe('number')
  })

  it('changes and keeps the bond of a companion', () => {
    const g = emptyGame()
    const m = addCompanion(g, { name: 'Иселда', role: '', hp: 12, maxHp: 12, ac: 12 })
    applyChanges(g, { party: { [m.id]: { bond: 5, bondNote: 'спаси я' } } })
    expect(g.party[0].bond).toBe(3)
    const back = parseGame(serializeGame(g))
    expect(back.party[0]).toMatchObject({ bond: 3, bondNote: 'спаси я' })
    expect(g.log.at(-1)!.text).toMatch(/отношение 0 → \+3/)
  })

  it('gives back one use of Second Wind on a short rest', () => {
    const g = emptyGame()
    g.hero.resources.push({ name: 'Second Wind', cur: 0, max: 2, reset: 'long' }, { name: 'Action Surge', cur: 0, max: 1, reset: 'short' }, { name: 'Слот', cur: 0, max: 2, reset: 'long' })
    rest(g, 'short')
    expect(g.hero.resources.map((r) => r.cur)).toEqual([1, 1, 0])
  })

  it('switches map and brings the companions along', () => {
    const g = emptyGame()
    setMap(g, 'a.webp')
    g.battle.tokens.push({ id: 'b', name: 'Балмонд', kind: 'pc', x: 2, y: 2, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' })
    const m = addCompanion(g, { name: 'Иселда', role: '', hp: 12, maxHp: 12, ac: 12 })
    g.battle.tokens = g.battle.tokens.filter((t) => t.id !== m.id)
    applyChanges(g, { map: 'maps/b.webp' })
    expect(g.battle.map).toBe('maps/b.webp')
    expect(g.battle.tokens.some((t) => t.id === m.id)).toBe(true)
  })
})

import { buildSessionPrompt, applySession } from '../claude/session'
import { parseNote } from '../vault/parse'
import { findMap } from './srd'
describe('memory and maps', () => {
  it('asks for the DM memory at session end and sends it every turn', () => {
    const solo = '# Соло\n\n## Текущо състояние\nВ мазето.\n'
    const sp = buildSessionPrompt(solo, '### 1\nнещо', emptyGame())
    expect(sp).toMatch(/"Памет на ДМ-а" се пише винаги/)
    const { text } = applySession(solo, { 'Памет на ДМ-а': '- Валмарк дължи услуга.' })
    expect(text).toMatch(/## Памет на ДМ-а\n- Валмарк дължи услуга\./)
    const note = parseNote('0. DM/Соло – Балмонд.md', text)
    const u = buildPromptParts({ game: emptyGame(), solo: note, notes: [], journalTail: '', action: 'x', includeSecrets: false }).user
    expect(u).toMatch(/## Памет на ДМ-а \(досега в кампанията\)\n- Валмарк дължи услуга\./)
  })
  it('finds a map by its file name', async () => {
    const v = await Vault.load(new MemorySource('m', new Map<string, string | Blob>([['_Система/Assets/Maps/Уличка в Стария град.webp', new Blob(['x'])], ['5. Приключения/X/map-02-001.the-way-is-blocked.jpg', new Blob(['x'])]])))
    expect(findMap(v, 'уличка в стария град')).toBe('_Система/Assets/Maps/Уличка в Стария град.webp')
    expect(findMap(v, 'the way is blocked')).toMatch(/blocked/)
    expect(findMap(v, 'дракон')).toBeUndefined()
    expect(findMap(v, 'map-02-001.the-way-is-blocked')).toBe('5. Приключения/X/map-02-001.the-way-is-blocked.jpg')
  })
})

import { roll } from './dice'
describe('fixes', () => {
  it('only attack rolls are critical', () => {
    const twenty = () => 0.99
    expect(roll('d20+3', undefined, twenty, true).text).toMatch(/КРИТИЧНО/)
    const check = roll('d20+3', undefined, twenty, false)
    expect(check.crit).toBe(false)
    expect(check.text).toMatch(/естествено 20$/)
    // Two equal dice with advantage: critical only on an attack.
    const tens = () => 0.45
    expect(roll('d20', 'adv', tens, true).crit).toBe(true)
    expect(roll('d20', 'adv', tens, false).text).not.toMatch(/КРИТИЧНО/)
  })

  it('takes a spell name from its definition and never makes an "undefined" resource', () => {
    const d = structuredClone(fixture) as { data: { spells: Record<string, unknown[]> } }
    d.data.spells.feat.push({ definition: { name: 'Misty Step' }, limitedUse: { maxUses: 1, numberUsed: 0, resetType: 2 } })
    d.data.spells.feat.push({ limitedUse: { maxUses: 1, numberUsed: 0, resetType: 2 } })
    const h = parseDdb(d)
    expect(h.resources.map((r) => r.name)).toContain('Misty Step')
    expect(h.resources.some((r) => /undefined/.test(r.name))).toBe(false)
    const g = emptyGame()
    g.hero.resources.push({ name: 'undefined', cur: 1, max: 1, reset: 'long' })
    importHero(g, h)
    expect(g.hero.resources.some((r) => r.name === 'undefined')).toBe(false)
    const saved = parseGame(JSON.stringify({ hero: { resources: [{ name: 'undefined', cur: 1, max: 1 }, { name: 'Second Wind', cur: 2, max: 2 }] } }))
    expect(saved.hero.resources.map((r) => r.name)).toEqual(['Second Wind'])
  })
})

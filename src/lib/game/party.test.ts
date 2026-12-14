import { describe, expect, it } from 'vitest'
import { applyChanges, describe as describeChanges, extractChanges } from '../claude/apply'
import { buildPrompt } from '../claude/prompt'
import { addCompanion, emptyGame, parseGame, removeCompanion, serializeGame, setCompanionHp, setTokenHp, type GameState } from './state'

function game(): GameState {
  const g = emptyGame()
  g.hero.name = 'Балмонд'
  g.battle.tokens = [{ id: 'balmond', name: 'Балмонд', kind: 'pc', x: 5, y: 6, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' }]
  return g
}

describe('party', () => {
  it('adds a companion with an ally token next to the hero, keeps HP in sync and saves', () => {
    const g = game()
    const m = addCompanion(g, { name: 'Иселда Куилмарк', role: 'човек, бард', hp: 18, maxHp: 18, ac: 13, note: '4. Персонажи/Иселда Куилмарк.md' })
    expect(m.id).toBe('иселда-куилмарк')
    expect(g.battle.tokens.find((t) => t.id === m.id)).toMatchObject({ kind: 'ally', x: 6, y: 6, hp: 18 })
    setCompanionHp(g, m.id, 11)
    expect(g.battle.tokens.find((t) => t.id === m.id)?.hp).toBe(11)
    setTokenHp(g, m.id, 15)
    expect(g.party[0].hp).toBe(15)
    const back = parseGame(serializeGame(g))
    expect(back.party[0]).toMatchObject({ name: 'Иселда Куилмарк', role: 'човек, бард', hp: 15, ac: 13, note: '4. Персонажи/Иселда Куилмарк.md' })
    removeCompanion(g, m.id)
    expect(g.party).toEqual([])
    expect(g.battle.tokens.some((t) => t.id === m.id)).toBe(false)
  })

  it('lets the DM add, hurt and dismiss companions, and tells it who is in the group', () => {
    const g = game()
    const c = extractChanges('```игра\n{"join":[{"id":"valmark","name":"Капитан Валмарк","role":"човек, войн","hp":20,"ac":16}]}\n```').changes!
    expect(describeChanges(g, c)).toEqual(['Капитан Валмарк се присъединява към групата'])
    applyChanges(g, c)
    expect(g.party[0]).toMatchObject({ id: 'valmark', hp: 20, maxHp: 20, ac: 16 })
    const hurt = extractChanges('```игра\n{"party":{"valmark":{"hp":12,"cond":"ранен"}}}\n```').changes!
    expect(describeChanges(g, hurt)).toEqual(['Капитан Валмарк: HP 20 → 12, състояния: ранен'])
    applyChanges(g, hurt)
    expect(g.battle.tokens.find((t) => t.id === 'valmark')).toMatchObject({ hp: 12, cond: 'ранен' })
    const p = buildPrompt({ game: g, notes: [], journalTail: '', action: 'x', includeSecrets: false })
    expect(p).toContain('## Групата (спътници)\n- Капитан Валмарк (valmark), човек, войн: 12/20 HP, AC 16, ранен')
    applyChanges(g, extractChanges('```игра\n{"leave":["valmark"]}\n```').changes!)
    expect(g.party).toEqual([])
    expect(g.battle.tokens.some((t) => t.id === 'valmark')).toBe(true) // stays on the map as an NPC
  })
})

it('describe sees initiative and turn of a companion joining in the same reply', () => {
  const g = parseGame('{}')
  const lines = describeChanges(g, { join: [{ id: 'valmark', name: 'Валмарк', hp: 20, ac: 16 }], init: { valmark: 18 }, turn: 'valmark' } as never)
  expect(lines.join('|')).not.toMatch(/Няма жетон/)
})

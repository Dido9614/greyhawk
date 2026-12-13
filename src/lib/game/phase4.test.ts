import { describe, expect, it } from 'vitest'
import fixture from '../ddb/fixture-balmond.json'
import { characterId, diffHero, importHero, parseDdb } from '../ddb/import'
import { emptyGame, endCombat, fogOf, fogRect, initiativeOrder, isRevealed, nextTurn, parseGame, rollInitiative, serializeGame, setFog, setInit, startCombat, type GameState } from './state'

function game(): GameState {
  const g = emptyGame()
  g.hero.name = 'Балмонд'
  g.battle.tokens = [
    { id: 'b', name: 'Балмонд', kind: 'pc', x: 0, y: 0, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 10, cond: '', initBonus: 3 },
    { id: 'g1', name: 'Гоблин 1', kind: 'foe', x: 3, y: 0, size: 1, hp: 7, maxHp: 7, speed: 30, moved: 0, cond: '', initBonus: 2 },
    { id: 'g2', name: 'Гоблин 2', kind: 'foe', x: 4, y: 0, size: 1, hp: 7, maxHp: 7, speed: 30, moved: 5, cond: '', initBonus: 2 },
  ]
  return g
}

describe('initiative', () => {
  it('rolls for foes only, orders, cycles turns and rounds', () => {
    const g = game()
    const seq = [0.5, 0.95] // d20 → 11, 20
    rollInitiative(g, () => seq.shift()!)
    expect(g.battle.tokens.map((t) => t.init)).toEqual([undefined, 13, 22])
    setInit(g, 'b', 15)
    expect(initiativeOrder(g).map((t) => t.id)).toEqual(['g2', 'b', 'g1'])
    startCombat(g)
    expect(g.battle.turn).toBe('g2')
    expect(g.battle.tokens.every((t) => t.moved === 0)).toBe(true)
    nextTurn(g)
    nextTurn(g)
    expect(g.battle.turn).toBe('g1')
    g.battle.tokens[2].moved = 30
    nextTurn(g)
    expect(g.battle).toMatchObject({ turn: 'g2', round: 2 })
    expect(g.battle.tokens[2].moved).toBe(0)
    expect(g.log.some((l) => l.text === 'Рунд 2')).toBe(true)
    endCombat(g)
    expect(initiativeOrder(g)).toEqual([])
    expect(g.battle.turn).toBeNull()
  })

  it('breaks ties by bonus', () => {
    const g = game()
    setInit(g, 'b', 12)
    setInit(g, 'g1', 12)
    expect(initiativeOrder(g)[0].id).toBe('b')
  })
})

describe('fog', () => {
  it('reveals and hides rectangles in order, and survives saving', () => {
    const g = game()
    const map = 'm.webp'
    expect(isRevealed(fogOf(g, map), 5, 5)).toBe(true) // fog off
    setFog(g, map, { on: true })
    expect(isRevealed(fogOf(g, map), 5, 5)).toBe(false)
    fogRect(g, map, 'r', 6, 6, 2, 2) // drag from bottom-right to top-left
    expect(isRevealed(fogOf(g, map), 4, 4)).toBe(true)
    expect(isRevealed(fogOf(g, map), 7, 4)).toBe(false)
    fogRect(g, map, 'h', 4, 4, 4, 4)
    expect(isRevealed(fogOf(g, map), 4, 4)).toBe(false)
    expect(isRevealed(fogOf(g, map), 5, 5)).toBe(true)
    const back = parseGame(serializeGame(g))
    expect(back.fog[map].ops).toHaveLength(2)
    expect(parseGame('{"fog":{"x":{"on":true,"ops":[["r",1,1,2,2],["z",1],"bad"]}}}').fog.x.ops).toEqual([['r', 1, 1, 2, 2]])
  })
})

describe('D&D Beyond import', () => {
  it('reads Balmond: scores, HP, AC, speed, initiative, uses and Eldritch Knight slots', () => {
    const h = parseDdb(JSON.stringify(fixture))
    expect(h).toMatchObject({ id: 174093785, name: 'Balmond', maxHp: 31, hp: 31, ac: 15, speed: 30, initBonus: 3, level: 3 })
    expect(h.scores).toEqual({ СИЛ: 16, ЛОВ: 16, ИЗД: 16, ИНТ: 18, МЪД: 16, ХАР: 9 })
    expect(h.classes).toBe('Fighter (Eldritch Knight) 3')
    const byName = Object.fromEntries(h.resources.map((r) => [r.name, r]))
    expect(byName['Action Surge']).toEqual({ name: 'Action Surge', max: 1, cur: 0, reset: 'short' })
    expect(byName['Second Wind']).toMatchObject({ max: 2, cur: 2, reset: 'long' })
    expect(byName['Unseen Servant']).toMatchObject({ max: 1, cur: 1 })
    expect(byName['Клетки 1-во ниво']).toEqual({ name: 'Клетки 1-во ниво', max: 2, cur: 2, reset: 'long' })
    expect(byName['Tactical Mind']).toBeUndefined()
  })

  it('previews and imports, keeping table-only resources and updating the hero token', () => {
    const g = game()
    g.hero.resources = [{ name: 'Вдъхновение', cur: 1, max: 1, reset: 'none' }, { name: 'Unseen Servant (безплатно)', cur: 0, max: 1, reset: 'long' }]
    const h = parseDdb(fixture)
    expect(diffHero(g, h).some((x) => x.startsWith('Име'))).toBe(false)
    importHero(g, h)
    expect(g.hero).toMatchObject({ name: 'Балмонд', maxHp: 31, ac: 15, ddbId: 174093785, initBonus: 3 })
    const names = g.hero.resources.map((r) => r.name)
    expect(names).toContain('Вдъхновение')
    expect(names.filter((n) => n.startsWith('Unseen Servant'))).toEqual(['Unseen Servant (безплатно)'])
    expect(g.hero.resources.find((r) => r.name === 'Unseen Servant (безплатно)')?.cur).toBe(1)
    expect(g.battle.tokens[0]).toMatchObject({ name: 'Балмонд', maxHp: 31, initBonus: 3 })
    const fresh = emptyGame()
    importHero(fresh, h)
    expect(fresh.hero.name).toBe('Balmond')
  })

  it('finds the id in links and rejects other JSON', () => {
    expect(characterId('https://www.dndbeyond.com/characters/174093785')).toBe(174093785)
    expect(characterId('174093785')).toBe(174093785)
    expect(characterId('няма')).toBeNull()
    expect(() => parseDdb('{"foo":1}')).toThrow('D&D Beyond')
  })
})

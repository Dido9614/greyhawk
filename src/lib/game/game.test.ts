import { describe, expect, it } from 'vitest'
import { MemorySource } from '../vault/source'
import { estimateGrid } from './grid'
import { damageHero, emptyGame, feet, moveToken, nextRound, parseGame, rest, serializeGame, setTokenHp, type GameState } from './state'
import { GameStore } from './store.svelte'

function sample(): GameState {
  const g = emptyGame()
  g.hero = { name: 'Балмонд', hp: 31, maxHp: 31, tempHp: 5, ac: 15, speed: 30, conditions: [], notes: '', inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, resources: [
    { name: 'Action Surge', cur: 0, max: 1, reset: 'short' },
    { name: 'Клетки 1-во ниво', cur: 0, max: 2, reset: 'long' },
  ] }
  g.battle.tokens = [
    { id: 'balmond', name: 'Балмонд', kind: 'pc', x: 5, y: 5, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' },
    { id: 'kultist', name: 'Култист', kind: 'foe', x: 7, y: 2, size: 1, hp: 9, maxHp: 9, speed: 30, moved: 0, cond: '' },
  ]
  return g
}

describe('state', () => {
  it('counts every square as 5 feet, diagonals too', () => {
    expect(feet({ x: 0, y: 0 }, { x: 3, y: 2 })).toBe(15)
    expect(feet({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0)
  })

  it('moves tokens, tracks movement and logs it', () => {
    const g = sample()
    moveToken(g, 'balmond', 7, 4)
    moveToken(g, 'balmond', 7, 6)
    expect(g.battle.tokens[0]).toMatchObject({ x: 7, y: 6, moved: 20 })
    expect(g.log.at(-1)?.text).toContain('общо 20/30')
    nextRound(g)
    expect(g.battle.tokens[0].moved).toBe(0)
    expect(g.battle.round).toBe(2)
  })

  it('clamps HP and spends temporary HP first', () => {
    const g = sample()
    setTokenHp(g, 'kultist', -4)
    expect(g.battle.tokens[1].hp).toBe(0)
    damageHero(g, 8)
    expect(g.hero).toMatchObject({ tempHp: 0, hp: 28 })
    expect(g.battle.tokens[0].hp).toBe(28) // the hero's token follows
  })

  it('restores resources on rests', () => {
    const g = sample()
    rest(g, 'short')
    expect(g.hero.resources.map((r) => r.cur)).toEqual([1, 0])
    g.hero.hp = 3
    rest(g, 'long')
    expect(g.hero.resources.map((r) => r.cur)).toEqual([1, 2])
    expect(g.hero.hp).toBe(31)
  })

  it('round-trips and repairs hand-edited files', () => {
    const g = sample()
    expect(parseGame(serializeGame(g)).battle.tokens).toEqual(g.battle.tokens)
    const fixed = parseGame('{"battle":{"tokens":[{"name":"Гоблин","x":2.6}]},"calib":{"m.webp":{"grid":70},"bad":{"grid":0}}}')
    expect(fixed.battle.tokens[0]).toMatchObject({ id: 't0', name: 'Гоблин', x: 3, kind: 'foe', size: 1 })
    expect(Object.keys(fixed.calib)).toEqual(['m.webp'])
    expect(fixed.hero.name).toBe('Герой')
  })
})

describe('store', () => {
  it('creates, saves after changes and reloads external edits', async () => {
    const src = new MemorySource('v', new Map())
    const store = new GameStore(src, 'save.json', 1)
    await store.load()
    expect(store.status).toBe('new')
    await store.create(sample())
    expect(store.status).toBe('saved')
    expect(parseGame(await src.readText('save.json')).hero.name).toBe('Балмонд')

    moveToken(store.game, 'kultist', 6, 3)
    store.changed()
    await store.flush()
    expect(parseGame(await src.readText('save.json')).battle.tokens[1].x).toBe(6)

    const ext = parseGame(await src.readText('save.json'))
    ext.battle.round = 9
    src.touch('save.json', serializeGame(ext), Date.now() + 10_000)
    expect(await store.checkExternal()).toBe(true)
    expect(store.game.battle.round).toBe(9)
    expect(await store.checkExternal()).toBe(false)
  })

  it('lets an outside edit win over a pending local change', async () => {
    const src = new MemorySource('v', new Map())
    const store = new GameStore(src, 'save.json', 1)
    await store.create(sample())
    const ext = parseGame(await src.readText('save.json'))
    ext.hero.hp = 1
    src.touch('save.json', serializeGame(ext), Date.now() + 10_000)
    store.game.hero.hp = 20
    store.changed()
    await store.flush()
    expect(store.game.hero.hp).toBe(1)
    expect(store.message).toContain('отвън')
  })
})

describe('grid detection', () => {
  function synth(w: number, h: number, g: number, ox: number, oy: number) {
    const gray = new Float32Array(w * h)
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const onX = Math.abs(((x - ox) % g + g) % g) < 1.5
        const onY = Math.abs(((y - oy) % g + g) % g) < 1.5
        gray[y * w + x] = (onX || onY ? 40 : 170) + rnd() * 60
      }
    return gray
  }

  it('finds spacing and offset on a noisy grid', () => {
    const r = estimateGrid(synth(700, 500, 70, 23, 41), 700, 500)
    expect(r.grid).toBeCloseTo(70, 0)
    expect(Math.abs(r.ox - 23)).toBeLessThan(3)
    expect(Math.abs(r.oy - 41)).toBeLessThan(3)
    expect(r.confidence).toBeGreaterThan(3)
  })

  it('reports in original pixels when the image was scaled down', () => {
    const r = estimateGrid(synth(600, 400, 50, 10, 10), 600, 400, 0.5) // original grid = 100 px
    expect(r.grid).toBeCloseTo(100, 0)
  })
})

describe('map scale', () => {
  it('counts 10 feet per square when the map says so', async () => {
    const { mapFeet } = await import('./state')
    const g = sample()
    g.battle.map = 'm.webp'
    g.calib['m.webp'] = { grid: 50, ox: 0, oy: 0, ft: 10 }
    expect(mapFeet(g)).toBe(10)
    moveToken(g, 'balmond', 7, 5)
    expect(g.battle.tokens[0].moved).toBe(20)
    expect(parseGame(serializeGame(g)).calib['m.webp'].ft).toBe(10)
  })
})

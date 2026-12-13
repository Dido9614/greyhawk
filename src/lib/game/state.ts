/**
 * Game state for solo play. Stored as JSON in the vault so the site and Claude (in chat)
 * read and write the same file. Everything here is plain data + pure helpers.
 */

export const SAVE_PATH = '0. DM/Соло/игра.json'
export const LOG_LIMIT = 200

export type TokenKind = 'pc' | 'foe' | 'ally' | 'npc'
export type AreaShape = 'circle' | 'cube' | 'cone' | 'line'
export type Reset = 'short' | 'long' | 'none'

export interface Resource {
  name: string
  cur: number
  max: number
  reset: Reset
}

export interface Hero {
  name: string
  hp: number
  maxHp: number
  tempHp: number
  ac: number
  speed: number
  resources: Resource[]
  conditions: string[]
  notes: string
}

export interface Token {
  id: string
  name: string
  kind: TokenKind
  x: number // grid column
  y: number // grid row
  size: number // squares per side
  hp: number
  maxHp: number
  speed: number
  moved: number // feet moved this turn
  cond: string
  hidden?: boolean
  color?: string
}

export interface Area {
  id: string
  shape: AreaShape
  size: number // feet: radius for circle, side for cube, length for cone and line
  cx: number // origin in grid units (may be fractional)
  cy: number
  angle: number // degrees, for cone and line
  label: string
}

export interface Calibration {
  grid: number // pixels per square
  ox: number // pixel offset of the first grid line
  oy: number
  /** Feet per square on this map (5 by default; some book maps use 10). */
  ft?: number
}

export interface Battle {
  map: string | null // vault path of the map image
  round: number
  turn: string | null // token id whose turn it is
  tokens: Token[]
  areas: Area[]
}

export interface LogEntry {
  t: string // ISO time
  text: string
}

export interface GameState {
  version: 1
  updated: string
  /** Where the hero is and what is happening, in a few sentences. */
  scene: string
  hero: Hero
  battle: Battle
  calib: Record<string, Calibration>
  recentMaps: string[]
  log: LogEntry[]
}

export function emptyGame(): GameState {
  return {
    version: 1,
    updated: new Date().toISOString(),
    scene: '',
    hero: { name: 'Герой', hp: 10, maxHp: 10, tempHp: 0, ac: 10, speed: 30, resources: [], conditions: [], notes: '' },
    battle: { map: null, round: 1, turn: null, tokens: [], areas: [] },
    calib: {},
    recentMaps: [],
    log: [],
  }
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)

/** Reads a save file, tolerating missing or hand-edited fields. */
export function parseGame(text: string): GameState {
  const raw = JSON.parse(text) as Partial<GameState> & Record<string, unknown>
  const base = emptyGame()
  const h = (raw.hero ?? {}) as Partial<Hero>
  const b = (raw.battle ?? {}) as Partial<Battle>
  return {
    version: 1,
    updated: str(raw.updated, base.updated),
    scene: str(raw.scene),
    hero: {
      name: str(h.name, base.hero.name),
      hp: num(h.hp, base.hero.hp),
      maxHp: num(h.maxHp, base.hero.maxHp),
      tempHp: num(h.tempHp, 0),
      ac: num(h.ac, base.hero.ac),
      speed: num(h.speed, base.hero.speed),
      resources: Array.isArray(h.resources)
        ? h.resources.map((r) => ({ name: str(r?.name, '?'), cur: num(r?.cur, 0), max: num(r?.max, 1), reset: (['short', 'long', 'none'].includes(r?.reset as string) ? r.reset : 'long') as Reset }))
        : [],
      conditions: Array.isArray(h.conditions) ? h.conditions.map(String) : [],
      notes: str(h.notes),
    },
    battle: {
      map: typeof b.map === 'string' ? b.map : null,
      round: Math.max(1, num(b.round, 1)),
      turn: typeof b.turn === 'string' ? b.turn : null,
      tokens: Array.isArray(b.tokens)
        ? b.tokens.map((t, i) => ({
            id: str(t?.id, 't' + i),
            name: str(t?.name, '?'),
            kind: (['pc', 'foe', 'ally', 'npc'].includes(t?.kind as string) ? t.kind : 'foe') as TokenKind,
            x: Math.round(num(t?.x, 0)),
            y: Math.round(num(t?.y, 0)),
            size: Math.max(1, Math.round(num(t?.size, 1))),
            hp: num(t?.hp, 1),
            maxHp: num(t?.maxHp, 1),
            speed: num(t?.speed, 30),
            moved: num(t?.moved, 0),
            cond: str(t?.cond),
            hidden: t?.hidden === true || undefined,
            color: typeof t?.color === 'string' ? t.color : undefined,
          }))
        : [],
      areas: Array.isArray(b.areas)
        ? b.areas.map((a, i) => ({
            id: str(a?.id, 'a' + i),
            shape: (['circle', 'cube', 'cone', 'line'].includes(a?.shape as string) ? a.shape : 'circle') as AreaShape,
            size: num(a?.size, 20),
            cx: num(a?.cx, 0),
            cy: num(a?.cy, 0),
            angle: num(a?.angle, 0),
            label: str(a?.label),
          }))
        : [],
    },
    calib: Object.fromEntries(
      Object.entries((raw.calib ?? {}) as Record<string, Partial<Calibration>>)
        .filter(([, c]) => c && num(c.grid, 0) > 2)
        .map(([k, c]) => [k, { grid: num(c.grid, 70), ox: num(c.ox, 0), oy: num(c.oy, 0), ...(num(c.ft, 5) !== 5 ? { ft: num(c.ft, 5) } : {}) }]),
    ),
    recentMaps: Array.isArray(raw.recentMaps) ? raw.recentMaps.filter((x): x is string => typeof x === 'string').slice(0, 12) : [],
    log: Array.isArray(raw.log) ? raw.log.slice(-LOG_LIMIT).map((e) => ({ t: str(e?.t), text: str(e?.text) })) : [],
  }
}

export function serializeGame(g: GameState): string {
  return JSON.stringify({ ...g, updated: new Date().toISOString() }, null, 2) + '\n'
}

/** D&D 2024 grid distance: every square, diagonal or not, counts the same (5 feet unless the map says otherwise). */
export function feet(a: { x: number; y: number }, b: { x: number; y: number }, perSquare = 5): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * perSquare
}

/** Feet per square of the map currently on the table. */
export function mapFeet(g: GameState): number {
  return (g.battle.map && g.calib[g.battle.map]?.ft) || 5
}

export function addLog(g: GameState, text: string) {
  g.log.push({ t: new Date().toISOString(), text })
  if (g.log.length > LOG_LIMIT) g.log.splice(0, g.log.length - LOG_LIMIT)
}

export function moveToken(g: GameState, id: string, x: number, y: number) {
  const t = g.battle.tokens.find((k) => k.id === id)
  if (!t || (t.x === x && t.y === y)) return
  const d = feet(t, { x, y }, mapFeet(g))
  t.x = x
  t.y = y
  t.moved += d
  addLog(g, `${t.name} се движи ${d} фута (общо ${t.moved}/${t.speed} този ход)`)
}

export function setTokenHp(g: GameState, id: string, hp: number) {
  const t = g.battle.tokens.find((k) => k.id === id)
  if (!t || t.hp === hp) return
  const d = hp - t.hp
  t.hp = Math.min(t.maxHp, Math.max(0, hp))
  addLog(g, `${t.name}: ${d > 0 ? '+' : ''}${d} HP → ${t.hp}/${t.maxHp}`)
}

export function setHeroHp(g: GameState, hp: number) {
  const h = g.hero
  const before = h.hp
  h.hp = Math.min(h.maxHp, Math.max(0, hp))
  if (h.hp !== before) addLog(g, `${h.name}: ${h.hp - before > 0 ? '+' : ''}${h.hp - before} HP → ${h.hp}/${h.maxHp}`)
  const pc = g.battle.tokens.find((t) => t.kind === 'pc' && t.name === h.name)
  if (pc) pc.hp = h.hp
}

/** Damage goes to temporary HP first, as in the rules. */
export function damageHero(g: GameState, amount: number) {
  const h = g.hero
  const fromTemp = Math.min(h.tempHp, amount)
  h.tempHp -= fromTemp
  setHeroHp(g, h.hp - (amount - fromTemp))
}

/** Puts a map on the table and remembers it among the recent ones. */
export function setMap(g: GameState, path: string | null) {
  if (g.battle.map === path) return
  g.battle.map = path
  if (path) g.recentMaps = [path, ...g.recentMaps.filter((p) => p !== path)].slice(0, 12)
  const name = path ? path.split('/').pop()!.replace(/\.\w+$/, '') : 'празна мрежа'
  addLog(g, `Карта: ${name}`)
}

export function nextRound(g: GameState) {
  g.battle.round += 1
  for (const t of g.battle.tokens) t.moved = 0
  addLog(g, `Рунд ${g.battle.round}`)
}

export function endTurn(g: GameState, id: string) {
  const t = g.battle.tokens.find((k) => k.id === id)
  if (t) t.moved = 0
}

export function rest(g: GameState, kind: 'short' | 'long') {
  for (const r of g.hero.resources) {
    if (r.reset === 'none') continue
    if (kind === 'long' || r.reset === 'short') r.cur = r.max
  }
  if (kind === 'long') {
    g.hero.hp = g.hero.maxHp
    g.hero.tempHp = 0
  }
  addLog(g, kind === 'long' ? 'Дълъг отдих' : 'Кратък отдих')
}

export function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-|-$/g, '') || 't'
  )
}

export function newTokenId(g: GameState, name: string): string {
  const base = slug(name)
  let id = base
  let i = 2
  while (g.battle.tokens.some((t) => t.id === id)) id = `${base}-${i++}`
  return id
}

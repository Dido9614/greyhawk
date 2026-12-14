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
  initBonus?: number
  /** D&D Beyond character id, when the hero was imported from there. */
  ddbId?: number
  xp?: number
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
  initBonus?: number
  /** Initiative roll; tokens without one are not in the turn order. */
  init?: number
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

/** Fog of war for one map: rectangles revealed ('r') or covered again ('h'), applied in order. */
export type FogOp = ['r' | 'h', number, number, number, number]
export interface Fog {
  on: boolean
  ops: FogOp[]
}

/** An NPC travelling with the hero. Has an ally token with the same id. */
export interface Companion {
  id: string
  name: string
  role: string // "човек, войн" or "капитан на стражата"
  hp: number
  maxHp: number
  ac: number
  cond: string
  /** Vault note about this NPC, sent to the DM with every turn. */
  note?: string
}

export interface Quest {
  text: string
  done: boolean
}

/** A check the DM asked for; the site shows it as a dice card until the next turn. */
export interface RollRequest {
  label: string
  formula: string // "d20+5", "2d6+3"
  mode?: 'adv' | 'dis'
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
  /** Short name of the place, shown as a scene title. */
  location: string
  objective: string
  quests: Quest[]
  roll: RollRequest | null
  party: Companion[]
  hero: Hero
  battle: Battle
  calib: Record<string, Calibration>
  fog: Record<string, Fog>
  recentMaps: string[]
  log: LogEntry[]
}

export function emptyGame(): GameState {
  return {
    version: 1,
    updated: new Date().toISOString(),
    scene: '',
    location: '',
    objective: '',
    quests: [],
    roll: null,
    party: [],
    hero: { name: 'Герой', hp: 10, maxHp: 10, tempHp: 0, ac: 10, speed: 30, resources: [], conditions: [], notes: '' },
    battle: { map: null, round: 1, turn: null, tokens: [], areas: [] },
    calib: {},
    fog: {},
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
    location: str(raw.location),
    objective: str(raw.objective),
    quests: Array.isArray(raw.quests) ? raw.quests.filter((q) => q && typeof q.text === 'string').map((q) => ({ text: q.text, done: q.done === true })) : [],
    roll: raw.roll && typeof raw.roll === 'object' && typeof (raw.roll as RollRequest).formula === 'string'
      ? { label: str((raw.roll as RollRequest).label, 'Хвърляне'), formula: (raw.roll as RollRequest).formula, ...(['adv', 'dis'].includes((raw.roll as RollRequest).mode as string) ? { mode: (raw.roll as RollRequest).mode } : {}) }
      : null,
    party: Array.isArray(raw.party)
      ? raw.party
          .filter((c) => c && typeof c.name === 'string')
          .map((c, i) => ({
            id: str(c.id, 'c' + i),
            name: c.name,
            role: str(c.role),
            hp: num(c.hp, 10),
            maxHp: num(c.maxHp, num(c.hp, 10)),
            ac: num(c.ac, 12),
            cond: str(c.cond),
            ...(typeof c.note === 'string' && c.note ? { note: c.note } : {}),
          }))
      : [],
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
      ...(typeof h.initBonus === 'number' ? { initBonus: h.initBonus } : {}),
      ...(typeof h.ddbId === 'number' ? { ddbId: h.ddbId } : {}),
      ...(typeof h.xp === 'number' ? { xp: h.xp } : {}),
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
            ...(typeof t?.initBonus === 'number' ? { initBonus: t.initBonus } : {}),
            ...(typeof t?.init === 'number' ? { init: t.init } : {}),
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
    fog: Object.fromEntries(
      Object.entries((raw.fog ?? {}) as Record<string, Partial<Fog>>)
        .filter(([, f]) => f && typeof f === 'object')
        .map(([k, f]) => [
          k,
          {
            on: f.on === true,
            ops: Array.isArray(f.ops)
              ? f.ops.filter((o): o is FogOp => Array.isArray(o) && (o[0] === 'r' || o[0] === 'h') && o.slice(1, 5).every((v) => typeof v === 'number')).slice(-500)
              : [],
          },
        ]),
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
  const c = g.party.find((m) => m.id === id)
  if (c) c.hp = t.hp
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

// ---------- Initiative ----------

export function d20(rng: () => number = Math.random): number {
  return 1 + Math.floor(rng() * 20)
}

/** Tokens in initiative order (highest first; ties by bonus, then name). */
export function initiativeOrder(g: GameState): Token[] {
  return g.battle.tokens
    .filter((t) => typeof t.init === 'number')
    .sort((a, b) => b.init! - a.init! || (b.initBonus ?? 0) - (a.initBonus ?? 0) || a.name.localeCompare(b.name, 'bg'))
}

export function setInit(g: GameState, id: string, value: number | undefined) {
  const t = g.battle.tokens.find((k) => k.id === id)
  if (!t) return
  if (value === undefined || !Number.isFinite(value)) delete t.init
  else t.init = Math.round(value)
}

/** Rolls for every token that has no initiative yet, except the player's characters. */
export function rollInitiative(g: GameState, rng: () => number = Math.random): string[] {
  const rolled: string[] = []
  for (const t of g.battle.tokens) {
    if (t.kind === 'pc' || typeof t.init === 'number') continue
    const r = d20(rng)
    t.init = r + (t.initBonus ?? 0)
    rolled.push(`${t.name} ${r}${t.initBonus ? (t.initBonus > 0 ? '+' : '') + t.initBonus : ''} = ${t.init}`)
  }
  if (rolled.length) addLog(g, 'Инициатива: ' + rolled.join(', '))
  return rolled
}

export function startCombat(g: GameState) {
  const order = initiativeOrder(g)
  if (!order.length) return
  g.battle.round = 1
  for (const t of g.battle.tokens) t.moved = 0
  g.battle.turn = order[0].id
  addLog(g, `Бой! Ред: ${order.map((t) => `${t.name} (${t.init})`).join(', ')}. На ход е ${order[0].name}.`)
}

/** Passes the turn to the next token in order; a new round starts after the last one. */
export function nextTurn(g: GameState) {
  const order = initiativeOrder(g)
  if (!order.length) return
  const i = order.findIndex((t) => t.id === g.battle.turn)
  let next = i + 1
  if (i < 0 || next >= order.length) {
    next = 0
    if (i >= 0) {
      g.battle.round += 1
      addLog(g, `Рунд ${g.battle.round}`)
    }
  }
  const t = order[next]
  t.moved = 0
  g.battle.turn = t.id
  addLog(g, `На ход е ${t.name}`)
}

export function endCombat(g: GameState) {
  for (const t of g.battle.tokens) {
    delete t.init
    t.moved = 0
  }
  g.battle.turn = null
  addLog(g, 'Боят свърши')
}

// ---------- Fog of war ----------

export function fogOf(g: GameState, map: string | null): Fog {
  const key = map ?? ''
  return g.fog[key] ?? { on: false, ops: [] }
}

export function setFog(g: GameState, map: string | null, f: Partial<Fog>) {
  const key = map ?? ''
  const cur = fogOf(g, map)
  g.fog[key] = { on: f.on ?? cur.on, ops: f.ops ?? cur.ops }
}

/** Adds a reveal or hide rectangle (in grid cells). A full-map op clears the history before it. */
export function fogRect(g: GameState, map: string | null, mode: 'r' | 'h', x0: number, y0: number, x1: number, y1: number) {
  const f = fogOf(g, map)
  const x = Math.min(x0, x1), y = Math.min(y0, y1)
  const op: FogOp = [mode, x, y, Math.abs(x1 - x0) + 1, Math.abs(y1 - y0) + 1]
  setFog(g, map, { on: true, ops: [...f.ops, op].slice(-500) })
}

/** True when the cell is uncovered after all ops. */
export function isRevealed(f: Fog, x: number, y: number): boolean {
  if (!f.on) return true
  let shown = false
  for (const [m, rx, ry, w, h] of f.ops) if (x >= rx && x < rx + w && y >= ry && y < ry + h) shown = m === 'r'
  return shown
}

// ---------- Party ----------

/** Adds a companion and puts an ally token next to the hero (or in the given cell). */
export function addCompanion(g: GameState, c: Omit<Companion, 'id' | 'cond'> & { id?: string; cond?: string }, at?: [number, number]): Companion {
  const id = c.id && !g.battle.tokens.some((t) => t.id === c.id) && !g.party.some((m) => m.id === c.id) ? c.id : newTokenId(g, c.name)
  const m: Companion = { id, name: c.name.trim(), role: c.role?.trim() ?? '', hp: c.hp, maxHp: Math.max(1, c.maxHp), ac: c.ac, cond: c.cond ?? '', ...(c.note ? { note: c.note } : {}) }
  g.party.push(m)
  if (!g.battle.tokens.some((t) => t.id === id)) {
    const hero = g.battle.tokens.find((t) => t.kind === 'pc')
    const [x, y] = at ?? (hero ? [hero.x + 1, hero.y] : [0, 0])
    g.battle.tokens.push({ id, name: m.name, kind: 'ally', x, y, size: 1, hp: m.hp, maxHp: m.maxHp, speed: 30, moved: 0, cond: m.cond, color: '#4fb07c' })
  }
  addLog(g, `${m.name} се присъединява към групата`)
  return m
}

export function removeCompanion(g: GameState, id: string, keepToken = false) {
  const m = g.party.find((c) => c.id === id)
  if (!m) return
  g.party = g.party.filter((c) => c.id !== id)
  if (!keepToken) g.battle.tokens = g.battle.tokens.filter((t) => t.id !== id)
  addLog(g, `${m.name} напуска групата`)
}

export function setCompanionHp(g: GameState, id: string, hp: number) {
  const m = g.party.find((c) => c.id === id)
  if (!m) return
  const before = m.hp
  m.hp = Math.min(m.maxHp, Math.max(0, Math.round(hp)))
  const t = g.battle.tokens.find((k) => k.id === id)
  if (t) t.hp = m.hp
  if (m.hp !== before) addLog(g, `${m.name}: ${m.hp - before > 0 ? '+' : ''}${m.hp - before} HP → ${m.hp}/${m.maxHp}`)
}

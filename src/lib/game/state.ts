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
  /** Ability scores by Bulgarian abbreviation (СИЛ, ЛОВ…), proficiency bonus, saves and skills, from D&D Beyond. */
  scores?: Record<string, number>
  prof?: number
  saves?: Record<string, number>
  skills?: Record<string, number>
  /** 'simple' / 'martial' weapon proficiency. */
  weaponProfs?: string[]
  /** Extra damage of one-handed melee attacks (Dueling). */
  duel?: number
  inventory: Item[]
  money: Money
  level?: number
  /** Death saving throws while at 0 HP. */
  death?: { s: number; f: number }
  spells?: Spell[]
  spellAttack?: number
  spellDc?: number
  /** Name of the spell the hero is concentrating on. */
  concentration?: string
}

export interface Spell {
  name: string
  level: number // 0 = cantrip
  note?: string
  conc?: boolean
  ritual?: boolean
  /** Spell attack, when the spell makes one. */
  attack?: boolean
  /** Ability of the saving throw it forces (СИЛ, ЛОВ…). */
  save?: string
  /** A resource that lets it be cast without a slot (feat or species spells). */
  free?: string
  /** Prepared or always known (from the sheet). */
  source?: string
}

/** Travelling between places: days pass, food is eaten, encounters are rolled. */
export interface Travel {
  on: boolean
  day: number
  dest: string
  /** Vault note with the encounter/weather table for the terrain. */
  table?: string
}

/** Something the hero carries. `note` links to the item's note in the vault (the SRD 2024). */
export interface Item {
  name: string
  qty: number
  note?: string
  equipped?: boolean
  /** Hand-set attack bonus and damage, when the computed ones are wrong. */
  hit?: number
  dmg?: string
}

export interface Money {
  cp: number
  sp: number
  ep: number
  gp: number
  pp: number
}
export const COINS = ['pp', 'gp', 'ep', 'sp', 'cp'] as const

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
  /** Statblock note in the vault (SRD Monster Manual or the adventure's). */
  stat?: string
  /** Searched for loot already. */
  looted?: boolean
  /** XP for defeating it was given already. */
  xpDone?: boolean
  /** Portrait image in the vault. */
  img?: string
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
  /** Statblock note for combat. */
  stat?: string
  /** How the companion feels about the hero: −3 (hostile) … +3 (devoted). */
  bond?: number
  bondNote?: string
  /** Portrait image in the vault. */
  img?: string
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
  travel?: Travel
  downtime?: Downtime
  /** In-game date on the Greyhawk calendar. */
  date?: { year: number; doy: number }
  /** Reputation with factions (−3…+3), by faction name. */
  factions?: Record<string, Faction>
  /** Reveal the fog around the hero automatically, radius in feet (0 = off). */
  fogAuto?: number
  /** Number of the last story turn of every finished session. */
  sessionEnds?: number[]
  /** The numbered area of the adventure map the hero is in ("5"). */
  area?: string
  /** What NPCs remember of the hero, by name. */
  npcs?: Record<string, NpcMemory>
  /** Rumours the hero has heard. */
  rumors?: { text: string; src?: string }[]
}

export interface NpcMemory {
  /** Attitude in a few words ("уважава го", "подозрителна"). */
  att?: string
  /** Facts and promises, newest last (at most 8). */
  notes: string[]
}

export interface Faction {
  rep: number
  why?: string
  path?: string
  heading?: string
}

/** Downtime by the vault's rules: Marks of Prestige (never spent, a threshold), free days, the current training. */
export interface Downtime {
  mop: number
  days: number
  training?: { name: string; done: number; total: number }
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
    hero: { name: 'Герой', hp: 10, maxHp: 10, tempHp: 0, ac: 10, speed: 30, resources: [], conditions: [], notes: '', inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 } },
    battle: { map: null, round: 1, turn: null, tokens: [], areas: [] },
    calib: {},
    fog: {},
    recentMaps: [],
    log: [],
  }
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
function numRecord(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const e = Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'number' && Number.isFinite(x)) as [string, number][]
  return e.length ? Object.fromEntries(e) : null
}
export function parseDowntime(d: Partial<Downtime>, base?: Downtime): Downtime {
  const tr = d.training
  const out: Downtime = { mop: Math.max(0, Math.round(num(d.mop, base?.mop ?? 0))), days: Math.max(0, Math.round(num(d.days, base?.days ?? 0))) }
  if (tr && typeof tr === 'object' && typeof tr.name === 'string' && tr.name.trim()) {
    out.training = { name: tr.name.trim(), done: Math.max(0, Math.round(num(tr.done, 0))), total: Math.max(1, Math.round(num(tr.total, 1))) }
  } else if (tr !== null && base?.training) out.training = base.training
  return out
}

function parseSpell(x: Partial<Spell> & { name: string }): Spell {
  return {
    name: x.name,
    level: Math.max(0, Math.min(9, Math.round(num(x.level, 0)))),
    ...(typeof x.note === 'string' && x.note ? { note: x.note } : {}),
    ...(x.conc ? { conc: true } : {}),
    ...(x.ritual ? { ritual: true } : {}),
    ...(x.attack ? { attack: true } : {}),
    ...(typeof x.save === 'string' && x.save ? { save: x.save } : {}),
    ...(typeof x.free === 'string' && x.free ? { free: x.free } : {}),
    ...(typeof x.source === 'string' && x.source ? { source: x.source } : {}),
  }
}
export function parseItem(it: Partial<Item> & { name: string }): Item {
  return {
    name: it.name.trim(),
    qty: Math.max(0, Math.round(num(it.qty, 1))),
    ...(typeof it.note === 'string' && it.note ? { note: it.note } : {}),
    ...(it.equipped === true ? { equipped: true } : {}),
    ...(typeof it.hit === 'number' ? { hit: it.hit } : {}),
    ...(typeof it.dmg === 'string' && it.dmg.trim() ? { dmg: it.dmg.trim() } : {}),
  }
}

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
            ...(typeof c.stat === 'string' && c.stat ? { stat: c.stat } : {}),
            ...(typeof c.bond === 'number' ? { bond: Math.max(-3, Math.min(3, Math.round(c.bond))) } : {}),
            ...(typeof c.bondNote === 'string' && c.bondNote ? { bondNote: c.bondNote } : {}),
            ...(typeof c.img === 'string' && c.img ? { img: c.img } : {}),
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
        ? h.resources.filter((r) => r && !/^(undefined|null)$/i.test(String(r.name))).map((r) => ({ name: str(r?.name, '?'), cur: num(r?.cur, 0), max: num(r?.max, 1), reset: (['short', 'long', 'none'].includes(r?.reset as string) ? r.reset : 'long') as Reset }))
        : [],
      conditions: Array.isArray(h.conditions) ? h.conditions.map(String) : [],
      notes: str(h.notes),
      ...(typeof h.initBonus === 'number' ? { initBonus: h.initBonus } : {}),
      ...(typeof h.ddbId === 'number' ? { ddbId: h.ddbId } : {}),
      ...(typeof h.xp === 'number' ? { xp: h.xp } : {}),
      ...(numRecord(h.scores) ? { scores: numRecord(h.scores)! } : {}),
      ...(typeof h.prof === 'number' ? { prof: h.prof } : {}),
      ...(numRecord(h.saves) ? { saves: numRecord(h.saves)! } : {}),
      ...(numRecord(h.skills) ? { skills: numRecord(h.skills)! } : {}),
      ...(Array.isArray(h.weaponProfs) ? { weaponProfs: h.weaponProfs.map(String) } : {}),
      ...(typeof h.duel === 'number' && h.duel ? { duel: h.duel } : {}),
      ...(typeof h.level === 'number' ? { level: h.level } : {}),
      ...(h.death && typeof h.death === 'object' ? { death: { s: Math.max(0, Math.min(3, num(h.death.s, 0))), f: Math.max(0, Math.min(3, num(h.death.f, 0))) } } : {}),
      ...(Array.isArray(h.spells) ? { spells: h.spells.filter((x) => x && typeof x.name === 'string').map(parseSpell) } : {}),
      ...(typeof h.spellAttack === 'number' ? { spellAttack: h.spellAttack } : {}),
      ...(typeof h.spellDc === 'number' ? { spellDc: h.spellDc } : {}),
      ...(typeof h.concentration === 'string' && h.concentration ? { concentration: h.concentration } : {}),
      inventory: Array.isArray(h.inventory) ? h.inventory.filter((it) => it && typeof it.name === 'string').map(parseItem) : [],
      money: Object.fromEntries(COINS.map((k) => [k, Math.max(0, Math.round(num((h.money as Partial<Money> | undefined)?.[k], 0)))])) as unknown as Money,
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
            ...(typeof t?.stat === 'string' && t.stat ? { stat: t.stat } : {}),
            ...(t?.looted === true ? { looted: true } : {}),
            ...(t?.xpDone === true ? { xpDone: true } : {}),
            ...(typeof t?.img === 'string' && t.img ? { img: t.img } : {}),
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
    ...(raw.date && typeof raw.date === 'object' && typeof (raw.date as { doy?: unknown }).doy === 'number'
      ? { date: { year: Math.round(num((raw.date as { year?: number }).year, 576)), doy: Math.max(1, Math.min(364, Math.round((raw.date as { doy: number }).doy))) } }
      : {}),
    ...(raw.factions && typeof raw.factions === 'object'
      ? {
          factions: Object.fromEntries(
            Object.entries(raw.factions as Record<string, Partial<Faction>>)
              .filter(([k, v]) => k && v && typeof v === 'object')
              .map(([k, v]) => [k, { rep: Math.max(-3, Math.min(3, Math.round(num(v.rep, 0)))), ...(typeof v.why === 'string' && v.why ? { why: v.why } : {}), ...(typeof v.path === 'string' ? { path: v.path } : {}), ...(typeof v.heading === 'string' ? { heading: v.heading } : {}) }]),
          ),
        }
      : {}),
    ...(typeof raw.fogAuto === 'number' && raw.fogAuto > 0 ? { fogAuto: raw.fogAuto } : {}),
    ...(typeof raw.area === 'string' && raw.area ? { area: raw.area } : {}),
    ...(raw.npcs && typeof raw.npcs === 'object'
      ? {
          npcs: Object.fromEntries(
            Object.entries(raw.npcs as Record<string, Partial<NpcMemory>>)
              .filter(([k, v]) => k && v && typeof v === 'object')
              .map(([k, v]) => [k, { ...(typeof v.att === 'string' && v.att ? { att: v.att } : {}), notes: Array.isArray(v.notes) ? v.notes.filter((x) => typeof x === 'string').slice(-8) : [] }]),
          ),
        }
      : {}),
    ...(Array.isArray(raw.rumors) ? { rumors: (raw.rumors as { text?: unknown; src?: unknown }[]).filter((r) => r && typeof r.text === 'string').map((r) => ({ text: r.text as string, ...(typeof r.src === 'string' ? { src: r.src } : {}) })) } : {}),
    ...(Array.isArray(raw.sessionEnds) ? { sessionEnds: (raw.sessionEnds as unknown[]).filter((x): x is number => typeof x === 'number').sort((x, y) => x - y) } : {}),
    ...(raw.downtime && typeof raw.downtime === 'object' ? { downtime: parseDowntime(raw.downtime as Partial<Downtime>) } : {}),
    ...(raw.travel && typeof raw.travel === 'object'
      ? { travel: { on: (raw.travel as Travel).on === true, day: Math.max(1, num((raw.travel as Travel).day, 1)), dest: str((raw.travel as Travel).dest), ...(typeof (raw.travel as Travel).table === 'string' ? { table: (raw.travel as Travel).table } : {}) } }
      : {}),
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
  clearDeathIfUp(g)
}

/** Damage goes to temporary HP first, as in the rules. */
export function damageHero(g: GameState, amount: number) {
  const h = g.hero
  if (amount > 0 && h.hp === 0) {
    // Damage at 0 HP is a failed death save.
    h.death ??= { s: 0, f: 0 }
    const d = h.death
    d.f = Math.min(3, d.f + 1)
    addLog(g, `${h.name}: щета при 0 HP, провал на спасяване срещу смърт (${d.f}/3)`)
    return
  }
  const fromTemp = Math.min(h.tempHp, amount)
  h.tempHp -= fromTemp
  setHeroHp(g, h.hp - (amount - fromTemp))
  concentrationCheck(g, amount)
}

/** Taking damage while concentrating: the site asks for the Constitution save (DC 10 or half the damage). */
export function concentrationCheck(g: GameState, damage: number) {
  const h = g.hero
  if (!h.concentration || damage <= 0) return
  if (h.hp === 0) {
    addLog(g, `${h.name}: концентрацията върху ${h.concentration} се прекъсва`)
    delete h.concentration
    if (g.roll?.label.startsWith('Концентрация')) g.roll = null
    return
  }
  const dc = Math.max(10, Math.floor(damage / 2))
  const bonus = h.saves?.['ИЗД'] ?? 0
  g.roll = { label: `Концентрация (${h.concentration}), спасяване ИЗД срещу DC ${dc}`, formula: `d20${bonus ? (bonus > 0 ? '+' : '') + bonus : ''}` }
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

/** Features that recover one use on a Short Rest even though they reset fully on a Long Rest (2024 rules). */
const ONE_ON_SHORT = /second wind|втори дъх/i

export function rest(g: GameState, kind: 'short' | 'long') {
  for (const r of g.hero.resources) {
    if (r.reset === 'none') continue
    if (kind === 'long' || r.reset === 'short') r.cur = r.max
    else if (ONE_ON_SHORT.test(r.name)) r.cur = Math.min(r.max, r.cur + 1)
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

/** Puts a token next to the hero for every companion that has none (after a map change, say). */
export function ensurePartyTokens(g: GameState): number {
  const hero = g.battle.tokens.find((t) => t.kind === 'pc')
  if (!hero) return 0
  let n = 0
  for (const m of g.party) {
    if (g.battle.tokens.some((t) => t.id === m.id)) continue
    const taken = (x: number, y: number) => g.battle.tokens.some((t) => t.x === x && t.y === y)
    const spots: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0]]
    const [dx, dy] = spots.find(([a, b]) => !taken(hero.x + a, hero.y + b)) ?? [1, 0]
    g.battle.tokens.push({ id: m.id, name: m.name, kind: 'ally', x: Math.max(0, hero.x + dx), y: Math.max(0, hero.y + dy), size: 1, hp: m.hp, maxHp: m.maxHp, speed: 30, moved: 0, cond: m.cond, color: '#4fb07c', ...(m.stat ? { stat: m.stat } : {}) })
    n++
  }
  return n
}

/** Adds (or removes, with a negative qty) items by name; quantities stack. */
export function changeItems(g: GameState, name: string, qty: number, note?: string): Item | null {
  const inv = g.hero.inventory
  const key = name.trim().toLowerCase()
  const cur = inv.find((i) => i.name.toLowerCase() === key)
  if (cur) {
    cur.qty = Math.max(0, cur.qty + qty)
    if (note && !cur.note) cur.note = note
    if (cur.qty === 0) g.hero.inventory = inv.filter((i) => i !== cur)
    return cur
  }
  if (qty <= 0) return null
  const it: Item = { name: name.trim(), qty, ...(note ? { note } : {}) }
  inv.push(it)
  return it
}

/** Adds coin deltas; never lets a coin go below zero. */
export function changeMoney(g: GameState, delta: Partial<Record<keyof Money, number>>) {
  for (const k of COINS) {
    const v = delta[k]
    if (typeof v === 'number' && Number.isFinite(v)) g.hero.money[k] = Math.max(0, Math.round(g.hero.money[k] + v))
  }
}

export const moneyText = (m: Money | undefined) => COINS.filter((k) => m?.[k]).map((k) => `${m![k]} ${k.toUpperCase()}`).join(', ') || '0 GP'

// ---------- Levels ----------

/** XP needed for each level (2024 rules), index = level − 1. */
export const XP_LEVELS = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000]

export function levelProgress(h: Hero): { level: number; xpLevel: number; next: number | null; from: number; ready: boolean } {
  const xp = h.xp ?? 0
  const xpLevel = XP_LEVELS.filter((v) => xp >= v).length
  const level = h.level ?? xpLevel
  const next = level < 20 ? XP_LEVELS[level] : null
  return { level, xpLevel, next, from: XP_LEVELS[level - 1] ?? 0, ready: xpLevel > level }
}

// ---------- Death saving throws ----------

/** Applies one death save roll (the d20 result). Returns what happened, in a short sentence. */
export function deathSave(g: GameState, d20roll: number): string {
  const h = g.hero
  h.death ??= { s: 0, f: 0 }
  const d = h.death
  let text: string
  if (d20roll === 20) {
    h.hp = 1
    delete h.death
    h.conditions = h.conditions.filter((c) => !/безсъзнание|стабилизиран/i.test(c))
    text = `${h.name}: естествено 20 на спасяване срещу смърт, идва на себе си с 1 HP`
  } else if (d20roll === 1) {
    d.f = Math.min(3, d.f + 2)
    text = `${h.name}: естествено 1 на спасяване срещу смърт, два провала (${d.s}/3 успеха, ${d.f}/3 провала)`
  } else if (d20roll >= 10) {
    d.s = Math.min(3, d.s + 1)
    text = `${h.name}: успешно спасяване срещу смърт (${d.s}/3 успеха, ${d.f}/3 провала)`
  } else {
    d.f = Math.min(3, d.f + 1)
    text = `${h.name}: неуспешно спасяване срещу смърт (${d.s}/3 успеха, ${d.f}/3 провала)`
  }
  if (h.death && h.death.s >= 3) {
    if (!h.conditions.includes('стабилизиран')) h.conditions.push('стабилизиран')
    text += '. Стабилизиран е.'
  } else if (h.death && h.death.f >= 3) {
    if (!h.conditions.includes('мъртъв')) h.conditions.push('мъртъв')
    text += '. Балмонд умира.'.replace('Балмонд', h.name)
  }
  addLog(g, text)
  return text
}

/** Clears the death saves once the hero has HP again. */
export function clearDeathIfUp(g: GameState) {
  if (g.hero.hp > 0 && g.hero.death) {
    delete g.hero.death
    g.hero.conditions = g.hero.conditions.filter((c) => !/^(стабилизиран|в безсъзнание)$/i.test(c))
  }
}

// ---------- Conditions ----------

/** Bulgarian condition words → the SRD 2024 condition note names. */
export const CONDITION_EN: Record<string, string> = {
  заслепен: 'Blinded', омаян: 'Charmed', оглушен: 'Deafened', изтощение: 'Exhaustion', изтощен: 'Exhaustion', уплашен: 'Frightened',
  сграбчен: 'Grappled', неспособен: 'Incapacitated', невидим: 'Invisible', парализиран: 'Paralyzed', вкаменен: 'Petrified',
  отровен: 'Poisoned', повален: 'Prone', обездвижен: 'Restrained', зашеметен: 'Stunned', 'в безсъзнание': 'Unconscious', безсъзнание: 'Unconscious',
}

/** SRD condition names found in a free-text condition string ("отровен, повален" → Poisoned, Prone). */
export function conditionNames(text: string): string[] {
  const t = text.toLowerCase()
  const out = new Set<string>()
  for (const [bg, en] of Object.entries(CONDITION_EN)) if (t.includes(bg)) out.add(en)
  for (const en of new Set(Object.values(CONDITION_EN))) if (t.includes(en.toLowerCase())) out.add(en)
  return [...out]
}

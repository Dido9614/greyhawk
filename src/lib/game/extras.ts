/**
 * XP and encounter difficulty (2024), spell areas on the map, the Greyhawk calendar with its two moons,
 * clues from the solo note, faction reputation and NPC portraits.
 */
import type { Vault } from '../vault/vault'
import type { Area, AreaShape, GameState, Token } from './state'

// ---------- XP and difficulty ----------

export const CR_XP: Record<string, number> = {
  '0': 10, '1/8': 25, '1/4': 50, '1/2': 100, '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800, '6': 2300, '7': 2900, '8': 3900,
  '9': 5000, '10': 5900, '11': 7200, '12': 8400, '13': 10000, '14': 11500, '15': 13000, '16': 15000, '17': 18000, '18': 20000,
  '19': 22000, '20': 25000, '21': 33000, '22': 41000, '23': 50000, '24': 62000, '25': 75000, '26': 90000, '27': 105000, '28': 120000,
  '29': 135000, '30': 155000,
}

/** XP of a statblock: "**CR** 1/8 (XP 25; PB +2)", or by its CR. */
export function xpOf(vault: Vault, statPath: string | undefined): number {
  const b = statPath ? vault.notes.get(statPath)?.body ?? '' : ''
  const xp = /\(XP\s*([\d,]+)/.exec(b)
  if (xp) return Number(xp[1].replace(/,/g, ''))
  const cr = /\*\*CR\*\*\s*([\d/]+)/.exec(b)
  return cr ? CR_XP[cr[1]] ?? 0 : 0
}

/** XP budget per character (2024 DMG): low, moderate, high; index = level − 1. */
export const BUDGET: [number, number, number][] = [
  [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500], [500, 750, 1100], [600, 1000, 1400], [750, 1300, 1700],
  [1000, 1700, 2100], [1300, 2000, 2600], [1600, 2300, 3100], [1900, 2900, 4100], [2200, 3700, 4700], [2600, 4200, 5400],
  [2900, 4900, 6200], [3300, 5400, 7800], [3800, 6100, 9800], [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000],
]

export interface Difficulty {
  xp: number
  low: number
  moderate: number
  high: number
  label: 'лесна' | 'ниска' | 'умерена' | 'висока' | 'смъртоносна'
  members: number
}

/** The party's budget (hero + living companions at the hero's level) and the XP of the living, visible foes. */
export function difficulty(g: GameState, vault: Vault, level: number): Difficulty {
  const lv = Math.max(1, Math.min(20, level))
  const members = 1 + g.party.filter((m) => m.hp > 0).length
  const [l, m, h] = BUDGET[lv - 1].map((v) => v * members)
  const xp = g.battle.tokens.filter((t) => t.kind === 'foe' && t.hp > 0 && !t.hidden).reduce((s, t) => s + xpOf(vault, t.stat), 0)
  const label = xp === 0 ? 'лесна' : xp < l ? 'лесна' : xp < m ? 'ниска' : xp < h ? 'умерена' : xp <= h * 1.5 ? 'висока' : 'смъртоносна'
  return { xp, low: l, moderate: m, high: h, label, members }
}

/** XP for foes that went down and were not counted yet; marks them counted. */
export function awardXp(g: GameState, vault: Vault): { xp: number; names: string[] } {
  let xp = 0
  const names: string[] = []
  for (const t of g.battle.tokens) {
    if (t.kind !== 'foe' || t.hp > 0 || t.xpDone || !t.stat) continue
    t.xpDone = true
    const v = xpOf(vault, t.stat)
    if (!v) continue
    xp += v
    names.push(t.name)
  }
  if (xp) g.hero.xp = (g.hero.xp ?? 0) + xp
  return { xp, names }
}

// ---------- Spell areas ----------

/** The area a spell note describes: "20-foot-radius Sphere", "15-foot Cone", "Line 100 feet long". */
export function spellArea(body: string): { shape: AreaShape; size: number; text: string } | null {
  body = body.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_m, t: string) => t.split('/').pop()!)
  const line = /Line\s+(\d+)\s+feet long/i.exec(body) ?? /(\d+)-foot(?:-long)?\s+Line/i.exec(body)
  const m = /(\d+)-foot(?:-radius)?\s+(Sphere|Cone|Cube|Cylinder|Emanation|Square)/i.exec(body)
  if (m) {
    const kind = m[2].toLowerCase()
    const shape: AreaShape = kind === 'cone' ? 'cone' : kind === 'cube' || kind === 'square' ? 'cube' : 'circle'
    return { shape, size: Number(m[1]), text: `${m[1]} фута ${{ circle: 'кълбо', cone: 'конус', cube: 'куб', line: 'линия' }[shape]}` }
  }
  if (line) return { shape: 'line', size: Number(line[1]), text: `${line[1]} фута линия` }
  return null
}

/** Corners of an area in cell units (cell size 1, same geometry as the map). */
function areaPoly(a: Area, ft: number): { circle?: { cx: number; cy: number; r: number }; poly?: number[][] } {
  const R = a.size / ft
  const t = (a.angle * Math.PI) / 180
  const { cx, cy } = a
  if (a.shape === 'circle') return { circle: { cx, cy, r: R } }
  if (a.shape === 'cube') return { poly: [[cx - R / 2, cy - R / 2], [cx + R / 2, cy - R / 2], [cx + R / 2, cy + R / 2], [cx - R / 2, cy + R / 2]] }
  if (a.shape === 'line') {
    const w = 0.5
    const ex = cx + Math.cos(t) * R
    const ey = cy + Math.sin(t) * R
    const nx = -Math.sin(t) * w
    const ny = Math.cos(t) * w
    return { poly: [[cx + nx, cy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [cx - nx, cy - ny]] }
  }
  const h = Math.atan(0.5)
  const L = R / Math.cos(h)
  return { poly: [[cx, cy], [cx + Math.cos(t - h) * L, cy + Math.sin(t - h) * L], [cx + Math.cos(t + h) * L, cy + Math.sin(t + h) * L]] }
}
function inPoly(p: number[][], x: number, y: number) {
  let ok = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]
    const [xj, yj] = p[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ok = !ok
  }
  return ok
}

/** Creatures touched by an area (any of five points of their space: centre and corners, slightly inside). */
export function tokensInArea(a: Area, tokens: Token[], ft = 5): Token[] {
  const geo = areaPoly(a, ft)
  return tokens.filter((t) => {
    const s = t.size || 1
    const pts = [[t.x + s / 2, t.y + s / 2], [t.x + 0.15, t.y + 0.15], [t.x + s - 0.15, t.y + 0.15], [t.x + 0.15, t.y + s - 0.15], [t.x + s - 0.15, t.y + s - 0.15]]
    return pts.some(([x, y]) => (geo.circle ? Math.hypot(x - geo.circle.cx, y - geo.circle.cy) <= geo.circle.r : inPoly(geo.poly!, x, y)))
  })
}

// ---------- The Greyhawk calendar ----------

/** The year of the Common Year calendar: 4 festival weeks of 7 days and 12 months of 28 days (364 days). */
export const GH_MONTHS: { name: string; days: number; festival?: boolean; season: 'зима' | 'пролет' | 'лято' | 'есен' }[] = [
  { name: 'Needfest', days: 7, festival: true, season: 'зима' },
  { name: 'Fireseek', days: 28, season: 'зима' },
  { name: 'Readying', days: 28, season: 'пролет' },
  { name: 'Coldeven', days: 28, season: 'пролет' },
  { name: 'Growfest', days: 7, festival: true, season: 'пролет' },
  { name: 'Planting', days: 28, season: 'пролет' },
  { name: 'Flocktime', days: 28, season: 'лято' },
  { name: 'Wealsun', days: 28, season: 'лято' },
  { name: 'Richfest', days: 7, festival: true, season: 'лято' },
  { name: 'Reaping', days: 28, season: 'лято' },
  { name: 'Goodmonth', days: 28, season: 'лято' },
  { name: 'Harvester', days: 28, season: 'есен' },
  { name: 'Brewfest', days: 7, festival: true, season: 'есен' },
  { name: 'Patchwall', days: 28, season: 'есен' },
  { name: "Ready'reat", days: 28, season: 'есен' },
  { name: 'Sunsebb', days: 28, season: 'зима' },
]
export const YEAR_DAYS = 364

export interface GhDate {
  year: number
  /** Day of the year, 1…364 (Needfest 1 = 1). */
  doy: number
}

export function monthOf(doy: number): { i: number; day: number } {
  let d = ((((doy - 1) % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS) + 1
  for (let i = 0; i < GH_MONTHS.length; i++) {
    if (d <= GH_MONTHS[i].days) return { i, day: d }
    d -= GH_MONTHS[i].days
  }
  return { i: 0, day: 1 }
}
export function toDoy(monthIndex: number, day: number): number {
  return GH_MONTHS.slice(0, monthIndex).reduce((s, m) => s + m.days, 0) + Math.max(1, Math.min(GH_MONTHS[monthIndex].days, day))
}
export function addDays(d: GhDate, n: number): GhDate {
  let doy = d.doy + n
  let year = d.year
  while (doy > YEAR_DAYS) {
    doy -= YEAR_DAYS
    year++
  }
  while (doy < 1) {
    doy += YEAR_DAYS
    year--
  }
  return { year, doy }
}
export const seasonOf = (d: GhDate) => GH_MONTHS[monthOf(d.doy).i].season

/**
 * The moons: Luna (28-day cycle, full on Fireseek 11 and every 28 days after, Richfest 4 among them) and
 * Celene (91 days, full on the 4th day of every festival week).
 */
export function moons(d: GhDate): { luna: string; celene: string } {
  const phase = (age: number, len: number) => {
    const p = (((age % len) + len) % len) / len
    if (p < 0.04 || p > 0.96) return 'пълна'
    if (p < 0.21) return 'намаляваща'
    if (p < 0.29) return 'последна четвърт'
    if (p < 0.46) return 'намаляваща'
    if (p < 0.54) return 'нова'
    if (p < 0.71) return 'растяща'
    if (p < 0.79) return 'първа четвърт'
    return 'растяща'
  }
  return { luna: phase(d.doy - 18, 28), celene: phase(d.doy - 4, 91) }
}

export function dateText(d: GhDate): string {
  const { i, day } = monthOf(d.doy)
  const m = GH_MONTHS[i]
  return `${day} ${m.name}${m.festival ? ' (празник)' : ''}, ${d.year} CY`
}

/** A date written by the DM or the player: "4 Growfest 576", "Planting 12". */
export function parseGhDate(text: string, year = 576): GhDate | null {
  const t = text.toLowerCase()
  const i = GH_MONTHS.findIndex((m) => t.includes(m.name.toLowerCase()))
  if (i < 0) return null
  const day = Number(/(?:^|\D)(\d{1,2})(?!\d)/.exec(t.replace(/\d{3,4}/g, ''))?.[1] ?? 1)
  const y = Number(/(\d{3,4})/.exec(t)?.[1] ?? year)
  return { year: y, doy: toDoy(i, day) }
}

// ---------- Clues from the solo note ----------

export interface Clue {
  text: string
  done: boolean
}

/** Check-box lines of the "Тайни и улики" section of the solo note. */
export function parseClues(solo: string): Clue[] {
  const m = /^## Тайни и улики[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(solo)
  if (!m) return []
  return [...m[1].matchAll(/^\s*[-*]\s*\[( |x|X)\]\s*(.+)$/gm)].map((x) => ({ text: x[2].trim(), done: x[1].toLowerCase() === 'x' }))
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()

/** Ticks the clues whose text contains (or is contained in) one of the given pieces. Returns the new note and what was ticked. */
export function markClues(solo: string, pieces: string[]): { text: string; marked: string[] } {
  const want = pieces.map(norm).filter((p) => p.length >= 4)
  const marked: string[] = []
  const text = solo.replace(/^## Тайни и улики[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/m, (sec) =>
    sec.replace(/^(\s*[-*]\s*)\[ \](\s*)(.+)$/gm, (line, a: string, b: string, body: string) => {
      const n = norm(body)
      if (!want.some((w) => n.includes(w) || w.includes(n.slice(0, 40)))) return line
      marked.push(body.trim())
      return `${a}[x]${b}${body}`
    }),
  )
  return { text, marked }
}

// ---------- Factions ----------

export interface FactionRef {
  name: string
  path: string
  heading?: string
}
const NOT_FACTION = /^(Политика|Гилдиите на|Членство|Тайни|Какво|Произход|Защо|Кодексът|Рангове|Хемокрафтът|Разклонения|Описание|История)/i

/** Factions from the notes in a folder named "…фракции…": the notes' ## and ### headings, or the note itself. */
export function factionList(vault: Vault): FactionRef[] {
  const out: FactionRef[] = []
  for (const n of vault.notes.values()) {
    if (!/фракци|гилдии/i.test(n.folder)) continue
    const heads = [...n.body.matchAll(/^#{2,3}\s+(.+?)\s*$/gm)].map((m) => m[1].replace(/^[^\p{L}]+/u, '').trim()).filter((h) => h && !NOT_FACTION.test(h))
    if (!heads.length || /^Орденът/i.test(n.name)) out.push({ name: n.title, path: n.path })
    else for (const h of heads) out.push({ name: h, path: n.path, heading: h })
  }
  return out
}

export function findFaction(list: FactionRef[], name: string): FactionRef | undefined {
  const w = norm(name)
  return list.find((f) => norm(f.name) === w) ?? list.find((f) => norm(f.name).includes(w) || (w.length > 5 && w.includes(norm(f.name))))
}

// ---------- Portraits ----------

/** First image of a note: frontmatter image/portrait/cover, or the first embedded picture. */
export function portraitOf(vault: Vault, notePath: string | undefined): string | undefined {
  const n = notePath ? vault.notes.get(notePath) : undefined
  if (!n) return undefined
  const fm = n.frontmatter
  for (const k of ['portrait', 'image', 'cover', 'img', 'портрет', 'изображение']) {
    const v = fm[k]
    if (typeof v === 'string' && v.trim()) {
      const t = v.replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim()
      const p = vault.resolve(t, n.path)
      if (p) return p
    }
  }
  const emb = /!\[\[([^\]|#]+\.(?:png|jpe?g|webp|gif|avif))(?:\|[^\]]*)?\]\]/i.exec(n.body) ?? /!\[[^\]]*\]\(([^)]+\.(?:png|jpe?g|webp|gif|avif))\)/i.exec(n.body)
  if (!emb) return undefined
  return vault.resolve(decodeURIComponent(emb[1].trim()), n.path) ?? undefined
}

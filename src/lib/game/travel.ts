/**
 * Travel days, random encounters and weather from the vault's "Регионални срещи" table note, loot and downtime helpers.
 * Table format (see the note's own help callout):
 *   ## Регион: <name>      Места: <names, comma-separated>
 *   - <result> [ден]/[нощ] [пролет]/[лято]/[есен]/[зима] {weight}
 *   {{Bandit|бандити}} links a statblock; dice like 1d4+1 are rolled; "RE 27" refers to another table.
 */
import type { Vault } from '../vault/vault'
import type { ParsedNote } from '../vault/parse'
import { roll } from './dice'

export interface Entry {
  text: string
  tags: string[]
  weight: number
}
export interface Region {
  name: string
  places: string[]
  entries: Entry[]
}
export interface Tables {
  path: string
  weather: Entry[]
  regions: Region[]
}

export const SEASONS = ['пролет', 'лято', 'есен', 'зима'] as const
export type Season = (typeof SEASONS)[number]

function parseEntries(block: string): Entry[] {
  const out: Entry[] = []
  for (const line of block.split('\n')) {
    const m = /^\s*-\s+(.+?)\s*$/.exec(line)
    if (!m) continue
    let text = m[1]
    let weight = 1
    text = text.replace(/\s*\{(\d+)\}\s*/g, (_x, w: string) => {
      weight = Number(w)
      return ' '
    })
    const tags: string[] = []
    text = text.replace(/\s*\[(ден|нощ|пролет|лято|есен|зима)\]/gi, (_x, t: string) => {
      tags.push(t.toLowerCase())
      return ''
    })
    out.push({ text: text.trim(), tags, weight })
  }
  return out
}

export function parseTables(note: ParsedNote): Tables {
  const parts = note.body.split(/^(?=## )/m)
  const t: Tables = { path: note.path, weather: [], regions: [] }
  for (const p of parts) {
    const head = /^## (.+)$/m.exec(p)?.[1].trim()
    if (!head) continue
    if (/^Времето/i.test(head)) t.weather = parseEntries(p)
    const r = /^Регион:\s*(.+)$/i.exec(head)
    if (r) {
      const places = (/^Места:\s*(.+)$/m.exec(p)?.[1] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
      t.regions.push({ name: r[1].trim(), places, entries: parseEntries(p) })
    }
  }
  return t
}

/** The encounter table note of the vault (by name), parsed. */
export function encounterTables(vault: Vault): Tables | null {
  const n = [...vault.notes.values()].find((x) => /^Регионални срещи$/i.test(x.name))
  return n ? parseTables(n) : null
}

/** Region whose name or places match a location ("Хомлет", "Road to Nulb"). */
export function regionFor(t: Tables, place: string): Region | undefined {
  const p = place.trim().toLowerCase()
  if (!p) return undefined
  return t.regions.find((r) => r.name.toLowerCase() === p || r.places.some((x) => x.toLowerCase() === p)) ?? t.regions.find((r) => [r.name, ...r.places].some((x) => p.includes(x.toLowerCase()) || x.toLowerCase().includes(p)))
}

/** A weighted pick among the entries allowed by the time of day and the season ("RE n" cross-references are skipped). */
export function pick(entries: Entry[], when: { time?: 'ден' | 'нощ'; season?: Season }, rng: () => number = Math.random): Entry | null {
  const ok = entries.filter((e) => {
    if (/^RE\s+\d+$/i.test(e.text)) return false
    const time = e.tags.filter((x) => x === 'ден' || x === 'нощ')
    const seas = e.tags.filter((x) => (SEASONS as readonly string[]).includes(x))
    if (time.length && when.time && !time.includes(when.time)) return false
    if (seas.length && when.season && !seas.includes(when.season)) return false
    return true
  })
  const total = ok.reduce((s, e) => s + e.weight, 0)
  if (!total) return null
  let r = rng() * total
  for (const e of ok) {
    r -= e.weight
    if (r < 0) return e
  }
  return ok.at(-1)!
}

/** Rolls the dice in an entry and turns {{Bandit|бандити}} into "бандити (Bandit)". Returns the statblock names too. */
export function resolveEntry(text: string, rng?: () => number): { text: string; stats: string[] } {
  const stats: string[] = []
  let out = text.replace(/\{\{([^|}]+)(?:\|([^}]+))?\}\}/g, (_m, stat: string, label?: string) => {
    stats.push(stat.trim())
    return `${(label ?? stat).trim()} (${stat.trim()})`
  })
  out = out.replace(/\b(\d*d\d+(?:\s*[+-]\s*\d+)?)\b/g, (m) => {
    try {
      return `${m} [${roll(m.replace(/\s+/g, ''), undefined, rng).total}]`
    } catch {
      return m
    }
  })
  return { text: out, stats }
}

export interface DayResult {
  weather: string | null
  day: { check: number; hit: boolean; text?: string; stats: string[] }
  night: { check: number; hit: boolean; text?: string; stats: string[] }
}

/** One day of travel: weather, then an encounter check by day and by night (d20, 16+ meets something). */
export function travelDay(t: Tables, region: Region | undefined, season: Season, rng: () => number = Math.random, threshold = 16): DayResult {
  const w = pick(t.weather, { season }, rng)
  const one = (time: 'ден' | 'нощ') => {
    const check = 1 + Math.floor(rng() * 20)
    const hit = !!region && check >= threshold
    if (!hit) return { check, hit, stats: [] as string[] }
    const e = pick(region!.entries, { time, season }, rng)
    if (!e) return { check, hit: false, stats: [] as string[] }
    const r = resolveEntry(e.text, rng)
    return { check, hit, text: r.text, stats: r.stats }
  }
  return { weather: w ? resolveEntry(w.text, rng).text : null, day: one('ден'), night: one('нощ') }
}

/** Season from a Greyhawk month name, when the location or scene mentions one. */
export function seasonOfMonth(text: string): Season | null {
  const t = text.toLowerCase()
  if (/(planting|flocktime|wealsun|growfest)/.test(t)) return 'пролет'
  if (/(reaping|goodmonth|harvester|richfest)/.test(t)) return 'лято'
  if (/(patchwall|ready'reat|brewfest)/.test(t)) return 'есен'
  if (/(sunsebb|fireseek|readying|coldeven|needfest)/.test(t)) return 'зима'
  return null
}

// ---------- Loot ----------

/** Challenge rating written in a statblock ("1/8", "3"). */
export function crOf(vault: Vault, statPath: string): string | null {
  const m = /\*\*CR\*\*\s*([\d/]+)/.exec(vault.notes.get(statPath)?.body ?? '')
  return m ? m[1] : null
}
/** Gear listed in a statblock ("Leather Armor, Light Crossbow, Scimitar"). */
export function gearOf(vault: Vault, statPath: string): string | null {
  const m = /\*\*Gear\*\*\s*([^\n]+)/.exec(vault.notes.get(statPath)?.body ?? '')
  return m ? m[1].replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').trim() : null
}

// ---------- Downtime ----------

/** The downtime rules note (by name) and its kinds of training (## headings under "Обучения"). */
export function downtimeNote(vault: Vault): { path: string; kinds: string[] } | null {
  const n = [...vault.notes.values()].find((x) => /^Система за Downtime$/i.test(x.name))
  if (!n) return null
  const i = n.body.search(/^# .*Обучения/m)
  const part = i >= 0 ? n.body.slice(i) : n.body
  const end = part.slice(2).search(/^# /m)
  const sec = end >= 0 ? part.slice(0, end + 2) : part
  const kinds = [...sec.matchAll(/^## (.+)$/gm)].map((m) => m[1].replace(/^[^\p{L}]+/u, '').trim())
  return { path: n.path, kinds }
}

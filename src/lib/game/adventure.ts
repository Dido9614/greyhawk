/**
 * Adventures in the vault: which note a battle map comes from, the numbered areas of that map (the room key),
 * and rumours written in the notes.
 */
import type { ParsedNote } from '../vault/parse'
import type { Vault } from '../vault/vault'
import { cleanText } from '../claude/prompt'

const IMG = /!\[\[([^\]|#]+?\.(?:png|jpe?g|webp|gif|avif))(?:\|[^\]]*)?\]\]/gi

/** "033-27-pc.webp" and "032-27-dm.webp" → "27": the player's and the DM's copy of a map share it. */
export function mapKey(file: string): string {
  return file
    .split('/')
    .pop()!
    .replace(/\.\w+$/, '')
    .toLowerCase()
    .replace(/^\d+[-_ ]+/, '')
    .replace(/[-_ ](pc|dm|player|players|gm|grid|nogrid|no-grid)$/i, '')
    .trim()
}

interface MapHit {
  path: string
  /** Character offset of the embed in the note body. */
  at: number
}
const cache = new WeakMap<Vault, { size: number; byKey: Map<string, MapHit> }>()

function index(vault: Vault): Map<string, MapHit> {
  const hit = cache.get(vault)
  if (hit && hit.size === vault.notes.size) return hit.byKey
  const byKey = new Map<string, MapHit>()
  for (const n of vault.notes.values()) {
    if (!n.body.includes('![[')) continue
    for (const m of n.body.matchAll(IMG)) {
      const k = mapKey(m[1])
      if (k && !byKey.has(k)) byKey.set(k, { path: n.path, at: m.index ?? 0 })
      const exact = m[1].split('/').pop()!.toLowerCase()
      if (!byKey.has('=' + exact)) byKey.set('=' + exact, { path: n.path, at: m.index ?? 0 })
    }
  }
  cache.set(vault, { size: vault.notes.size, byKey })
  return byKey
}

/** The note (and place in it) where the map on the table is shown. */
export function mapSource(vault: Vault, mapPath: string | null | undefined): MapHit | null {
  if (!mapPath) return null
  const idx = index(vault)
  const file = mapPath.split('/').pop()!.toLowerCase()
  return idx.get('=' + file) ?? idx.get(mapKey(file)) ?? null
}

export interface AreaRef {
  id: string
  name: string
  level: number
  /** Offset of the heading line in the note body. */
  at: number
}

const AREA_RE = /^(#{2,6})\s+(?:(?:Зона|Area|Стая|Room|Локация)\s+)?([A-ZА-Я]?\d{1,3}[a-zа-я]?)[.):]\s+(.+?)\s*$/gm

/** Numbered areas of a map: those in the section where the map is embedded, else all of the note. */
export function areasOf(note: ParsedNote, at = 0): AreaRef[] {
  const b = note.body
  const all: AreaRef[] = [...b.matchAll(AREA_RE)].map((m) => ({ id: m[2], name: m[3].replace(/[*_]/g, ''), level: m[1].length, at: m.index ?? 0 }))
  // The section (## level) that holds the embed.
  const heads = [...b.matchAll(/^(#{1,2})\s+.+$/gm)].map((m) => m.index ?? 0)
  const start = heads.filter((h) => h <= at).pop() ?? 0
  const end = heads.find((h) => h > at) ?? b.length
  const inSection = all.filter((a) => a.at >= start && a.at < end)
  const list = inSection.length >= 2 ? inSection : all
  // One entry per id (the first), at most 60.
  const seen = new Set<string>()
  return list.filter((a) => !seen.has(a.id.toLowerCase()) && seen.add(a.id.toLowerCase())).slice(0, 60)
}

/** Text of one area: from its heading to the next heading of the same or a higher level. */
export function areaText(note: ParsedNote, area: AreaRef, max = 2600): string {
  const b = note.body
  const rest = b.slice(area.at)
  const nl = rest.indexOf('\n')
  const after = nl < 0 ? '' : rest.slice(nl + 1)
  const stop = new RegExp(`^#{1,${area.level}}\\s`, 'm').exec(after)
  const body = cleanText((stop ? after.slice(0, stop.index) : after).replace(IMG, '')).trim()
  return body.length > max ? body.slice(0, max).replace(/\s+\S*$/, '') + ' …' : body
}

export function findArea(areas: AreaRef[], want: string | undefined): AreaRef | undefined {
  if (!want) return undefined
  const w = want.trim().toLowerCase().replace(/^(зона|area|стая|room)\s+/, '').replace(/[.)]$/, '')
  return areas.find((a) => a.id.toLowerCase() === w) ?? areas.find((a) => a.name.toLowerCase().includes(w) && w.length > 3)
}

// ---------- Rumours ----------

export interface RumorRef {
  text: string
  src: string
}

/** Rumours written in a note: list items or table rows under a heading with "слух"/"rumor". */
export function rumorsIn(note: ParsedNote): RumorRef[] {
  const out: RumorRef[] = []
  const b = note.body
  for (const m of b.matchAll(/^(#{2,6})\s+.*(?:слух|rumou?r).*$/gim)) {
    const level = m[1].length
    const after = b.slice((m.index ?? 0) + m[0].length)
    const stop = new RegExp(`^#{1,${level}}\\s`, 'm').exec(after)
    const sec = stop ? after.slice(0, stop.index) : after.slice(0, 6000)
    for (const line of sec.split('\n')) {
      let t = ''
      const li = /^\s*(?:[-*]|\d+[.)])\s+(.+)$/.exec(line)
      if (li) t = li[1]
      else if (/^\s*\|/.test(line) && !/^\s*\|\s*:?-{2,}/.test(line)) {
        const cells = line.split('|').map((c) => c.trim()).filter(Boolean)
        const best = cells.sort((a, c) => c.length - a.length)[0] ?? ''
        if (best.length > 25) t = best
      }
      t = cleanText(t).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[*_]/g, '').trim()
      if (t.length > 20 && t.length < 600) out.push({ text: t, src: note.path })
    }
  }
  return out
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
export const sameRumor = (a: string, b: string) => {
  const x = norm(a)
  const y = norm(b)
  return x === y || (x.length > 24 && y.includes(x.slice(0, 40))) || (y.length > 24 && x.includes(y.slice(0, 40)))
}

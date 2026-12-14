/**
 * Links the game to the rules notes in the vault (the SRD 2024 under _Система/Assets/SRD, and any other
 * note tagged equipment / magicitem / creature): items, weapon attacks, statblocks and battle maps.
 */
import type { ParsedNote } from '../vault/parse'
import type { Vault } from '../vault/vault'
import { cleanText } from '../claude/prompt'
import { conditionNames, type GameState, type Hero, type Item, type Token } from './state'

type Kind = 'item' | 'creature' | 'spell' | 'condition'
interface Index {
  item: Map<string, string>
  creature: Map<string, string>
  spell: Map<string, string>
  condition: Map<string, string>
}
const cache = new WeakMap<Vault, { size: number; index: Index }>()

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/[^\p{L}\p{N}+' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

function tagsOf(n: ParsedNote): string[] {
  const fm = n.frontmatter.tags
  const list = Array.isArray(fm) ? fm.map(String) : typeof fm === 'string' ? [fm] : []
  return [...list, ...n.tags].map((t) => t.replace(/^#/, '').toLowerCase())
}
function kindOfNote(n: ParsedNote): Kind | null {
  const t = tagsOf(n)
  if (t.includes('creature')) return 'creature'
  if (t.includes('spell')) return 'spell'
  if (t.includes('condition')) return 'condition'
  if (t.includes('equipment') || t.includes('magicitem')) return 'item'
  return null
}

export const isItemNote = (n: ParsedNote | undefined) => !!n && kindOfNote(n) === 'item'
export const isCreatureNote = (n: ParsedNote | undefined) => !!n && kindOfNote(n) === 'creature'

/** Search among item (or creature) notes: exact-ish names first, then the vault's full-text search. */
export function searchNotes(vault: Vault, q: string, kind: Kind, limit = 6): ParsedNote[] {
  const want = norm(q)
  if (want.length < 2) return []
  const check = kind === 'item' ? isItemNote : isCreatureNote
  const out: ParsedNote[] = []
  for (const [key, p] of index(vault)[kind]) if (key.startsWith(want) && !out.some((n) => n.path === p)) out.push(vault.notes.get(p)!)
  out.sort((a, b) => a.name.length - b.name.length)
  for (const h of vault.find(q, 40)) {
    const n = vault.notes.get(h.id)
    if (check(n) && !out.includes(n!)) out.push(n!)
  }
  return out.slice(0, limit)
}

/** Items used up when used: potions, scrolls, ammunition, consumable gear. */
export function isConsumable(vault: Vault, path: string | undefined): boolean {
  const n = path ? vault.notes.get(path) : undefined
  if (!n) return false
  return /^\*(Potion|Scroll)|Potion|Scroll|Ammunition|Poison|Adventuring Gear\/(Acid|Alchemist|Antitoxin|Oil|Holy Water|Healer|Rations)/i.test(n.path + '\n' + n.body.slice(0, 200))
}

function index(vault: Vault): Index {
  const hit = cache.get(vault)
  if (hit && hit.size === vault.notes.size) return hit.index
  const idx: Index = { item: new Map(), creature: new Map(), spell: new Map(), condition: new Map() }
  for (const n of vault.notes.values()) {
    const k = kindOfNote(n)
    if (!k) continue
    const m = idx[k]
    // SRD notes win over copies elsewhere; the first one of a name wins otherwise.
    const put = (key: string) => {
      const kk = norm(key)
      if (!kk) return
      const old = m.get(kk)
      if (!old || (!/\/SRD\//.test(old) && /\/SRD\//.test(n.path))) m.set(kk, n.path)
    }
    put(n.name)
    put(n.title)
    for (const a of n.aliases) put(a)
    if (k === 'item') {
      const head = /^####\s+(.+?)(?:\s*\[\[|$)/m.exec(n.body)
      if (head) put(head[1])
      put(n.name.replace(/\s+Armor$/i, ''))
    }
  }
  cache.set(vault, { size: vault.notes.size, index: idx })
  return idx
}

function lookup(vault: Vault, kind: Kind, name: string): string | undefined {
  const m = index(vault)[kind]
  const tries = [name, name.replace(/\s*\(.*?\)\s*$/, ''), name.replace(/s$/i, ''), name + ' Armor', name.replace(/^(a|an|the)\s+/i, '')]
  for (const t of tries) {
    const p = m.get(norm(t))
    if (p) return p
  }
  return undefined
}

/** Vault path of an item note (Scimitar, Potion of Healing, Studded Leather…). */
export const findItem = (vault: Vault, name: string) => lookup(vault, 'item', name)
export const findSpell = (vault: Vault, name: string) => lookup(vault, 'spell', name)
export const findCondition = (vault: Vault, name: string) => lookup(vault, 'condition', name)

/** Text of the SRD note for a condition name (Grappled…), without links. */
export function conditionText(vault: Vault, en: string): string {
  const p = findCondition(vault, en)
  return p ? cleanText(vault.notes.get(p)!.body).replace(/\n+/g, ' ') : ''
}

export interface SpellInfo {
  attack: boolean
  save?: string
  dmg?: string
  dmgType?: string
  heal?: string
  conc: boolean
  castTime?: string
  range?: string
}
const SAVE_BG: Record<string, string> = { strength: 'СИЛ', dexterity: 'ЛОВ', constitution: 'ИЗД', intelligence: 'ИНТ', wisdom: 'МЪД', charisma: 'ХАР' }

/** What a spell note says about attacks, saves and dice; cantrip dice grow with the hero's level. */
export function spellInfo(vault: Vault, path: string, heroLevel = 1): SpellInfo | null {
  const n = vault.notes.get(path)
  if (!n) return null
  const b = n.body.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_m, t: string) => t.split('/').pop()!)
  const save = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw/i.exec(b)
  const dmg = /(\d+d\d+(?:\s*\+\s*\d+)?)\s+(\w+)\s+damage/i.exec(b)
  const heal = /regains?\s+(?:a number of )?(?:Hit Points equal to\s+)?(\d+d\d+)/i.exec(b)
  let dice = dmg?.[1].replace(/\s+/g, '')
  if (dice && /Cantrip/i.test(b.slice(0, 300))) {
    const tier = heroLevel >= 17 ? 4 : heroLevel >= 11 ? 3 : heroLevel >= 5 ? 2 : 1
    dice = dice.replace(/^(\d+)d/, (_m, c: string) => `${Number(c) * tier}d`)
  }
  return {
    attack: /spell attack/i.test(b),
    ...(save ? { save: SAVE_BG[save[1].toLowerCase()] } : {}),
    ...(dice ? { dmg: dice, dmgType: dmg![2] } : {}),
    ...(heal ? { heal: heal[1] } : {}),
    conc: /Concentration/i.test(/\*\*Duration:\*\*([^\n]*)/.exec(b)?.[1] ?? ''),
    ...(/\*\*Casting Time:\*\*\s*([^\n]+)/.exec(b) ? { castTime: /\*\*Casting Time:\*\*\s*([^\n]+)/.exec(b)![1].trim() } : {}),
    ...(/\*\*Range:\*\*\s*([^\n]+)/.exec(b) ? { range: /\*\*Range:\*\*\s*([^\n]+)/.exec(b)![1].trim() } : {}),
  }
}

/** Vault path of a statblock (Bandit, Guard, Goblin Warrior…). */
export const findCreature = (vault: Vault, name: string) => lookup(vault, 'creature', name)

// ---------- Weapons ----------

export interface WeaponInfo {
  dice: string
  type: string
  category: 'simple' | 'martial'
  ranged: boolean
  finesse: boolean
  light: boolean
  twoHanded: boolean
  versatile?: string
  mastery?: string
  masteryNote?: string
  range?: string
  magic: number
}

export function weaponInfo(vault: Vault, path: string, depth = 0): WeaponInfo | null {
  const n = vault.notes.get(path)
  if (!n) return null
  const body = n.body
  const dmg = /\*\*Damage:\*\*\s*(\d+d\d+|\d+)\s*([A-Za-z]+)?/.exec(body)
  if (!dmg) {
    // A magic weapon ("Longsword, +2"): the base weapon's note has the numbers.
    if (depth) return null
    const base = /^(.+?),\s*\+(\d)/.exec(n.name)
    const basePath = base && findItem(vault, base[1])
    const info = basePath ? weaponInfo(vault, basePath, 1) : null
    return info && { ...info, magic: Number(base![2]) }
  }
  const cat = /^\*(Simple|Martial)\s+(Melee|Ranged)\*/im.exec(body)
  const props = /\*\*Properties:\*\*([^\n]*)/.exec(body)?.[1] ?? ''
  const has = (p: string) => new RegExp(`\\b${p}\\b`, 'i').test(props)
  const mastery = /\*\*Mastery:\*\*\s*\[\[([^\]]+)\]\]/.exec(body)
  let masteryName: string | undefined
  let masteryNote: string | undefined
  if (mastery) {
    const [target, alias] = mastery[1].split('|')
    masteryName = (alias ?? target.split('/').pop()!).trim()
    masteryNote = vault.resolve(target.trim(), path)
  }
  const ranged = cat ? cat[2].toLowerCase() === 'ranged' : has('Ammunition')
  return {
    dice: dmg[1],
    type: dmg[2] ?? '',
    category: cat?.[1].toLowerCase() === 'martial' ? 'martial' : 'simple',
    ranged,
    finesse: has('Finesse'),
    light: has('Light'),
    twoHanded: has('Two-Handed'),
    ...(/Versatile\]*\s*\((\d+d\d+)\)/i.exec(props) ? { versatile: /Versatile\]*\s*\((\d+d\d+)\)/i.exec(props)![1] } : {}),
    ...(masteryName ? { mastery: masteryName } : {}),
    ...(masteryNote ? { masteryNote } : {}),
    ...(/Range\s+(\d+\/\d+)/.exec(props) ? { range: /Range\s+(\d+\/\d+)/.exec(props)![1] } : {}),
    magic: 0,
  }
}

export interface Attack {
  item: Item
  name: string
  hit: number | null
  dmg: string | null
  info: WeaponInfo | null
  note: string
}

const mod = (score: number | undefined) => Math.floor(((score ?? 10) - 10) / 2)
const signed = (n: number) => (n ? (n > 0 ? '+' : '') + n : '')

/** Attack bonus and damage of every weapon the hero carries (hand-set values win). */
export function attacksOf(hero: Hero, vault: Vault): Attack[] {
  const out: Attack[] = []
  // Dueling needs one weapon in hand: two equipped weapons (fighting with both) cancel it.
  const inHand = hero.inventory.filter((i) => i.equipped && i.note && weaponInfo(vault, i.note)).length
  for (const item of hero.inventory) {
    const info = item.note ? weaponInfo(vault, item.note) : null
    if (!info && item.hit === undefined && !item.dmg) continue
    let hit: number | null = item.hit ?? null
    let dmg: string | null = item.dmg ?? null
    const notes: string[] = []
    if (info && hero.scores) {
      const str = mod(hero.scores['СИЛ'])
      const dex = mod(hero.scores['ЛОВ'])
      const m = info.ranged ? dex : info.finesse ? Math.max(str, dex) : str
      const prof = !hero.weaponProfs || hero.weaponProfs.includes(info.category) ? hero.prof ?? 2 : 0
      const duel = !info.ranged && !info.twoHanded && hero.duel && inHand < 2 ? hero.duel : 0
      hit ??= m + prof + info.magic
      dmg ??= `${info.dice}${signed(m + info.magic + duel)}`
      if (duel) notes.push(`+${duel} от Дуел (само с едно оръжие в ръка)`)
      else if (hero.duel && !info.ranged && !info.twoHanded) notes.push('без Дуел: две оръжия в ръка')
    }
    if (info) {
      if (info.mastery) notes.unshift(`майсторство ${info.mastery}`)
      if (info.light) notes.push('лека: втората атака е без модификатора към щетата')
      if (info.range) notes.push(`обхват ${info.range}`)
      if (info.versatile) notes.push(`с две ръце ${info.versatile}`)
    }
    out.push({ item, name: item.name, hit, dmg: dmg && info?.type && !item.dmg ? `${dmg} ${info.type}` : dmg, info, note: notes.join(' · ') })
  }
  return out.sort((a, b) => Number(!!b.item.equipped) - Number(!!a.item.equipped))
}

// ---------- Statblocks ----------

export function statNumbers(vault: Vault, path: string): { hp?: number; ac?: number; init?: number; speed?: number } {
  const b = vault.notes.get(path)?.body ?? ''
  const g = (re: RegExp) => {
    const m = re.exec(b)
    return m ? Number(m[1]) : undefined
  }
  return { hp: g(/\*\*HP\*\*\s*(\d+)/), ac: g(/\*\*AC\*\*\s*(\d+)/), init: g(/\*\*Initiative\*\*\s*([+-]?\d+)/), speed: g(/\*\*Speed\*\*\s*(\d+)/) }
}

/** A statblock as compact text for the DM: no tables of layout, no check boxes, no images. */
export function compactStat(vault: Vault, path: string, max = 1800): string {
  const n = vault.notes.get(path)
  if (!n) return ''
  const lines = n.body
    .replace(/^>\s?/gm, '')
    .replace(/\[!checks[\s\S]*?(?=\n\s*\n|\n\*\*\*|\n###|$)/g, '')
    .split('\n')
    .map((l) => {
      const ab = /^\|\s*\*\*(\w+)\*\*\s*\|\s*(\d+)\s*\|\s*([+-]\d+)\s*\|\s*([+-]\d+)\s*\|\s*\*\*(\w+)\*\*\s*\|\s*(\d+)\s*\|\s*([+-]\d+)\s*\|\s*([+-]\d+)\s*\|/.exec(l)
      return ab ? `${ab[1]} ${ab[2]} (${ab[3]}, спас. ${ab[4]}) · ${ab[5]} ${ab[6]} (${ab[7]}, спас. ${ab[8]})` : l
    })
    .filter((l) => !/^\s*\|/.test(l) && !/^\s*-\s*(\[ \])?\s*$/.test(l) && !/^\s*\*\*(Habitat|Treasure)\*\*\s*$/.test(l) && !/^\[!infobox/.test(l))
    .join('\n')
  const text = cleanText(lines).replace(/^#\s+/m, '').replace(/\n{2,}/g, '\n')
  return text.length > max ? text.slice(0, max).replace(/\n[^\n]*$/, '') + '\n…' : text
}

// ---------- Linking ----------

/** Fills in missing note links: items → item notes, statblock names → statblock notes. Returns what was not found. */
export function linkNotes(g: GameState, vault: Vault): string[] {
  const missing: string[] = []
  for (const it of g.hero.inventory) {
    if (it.note && vault.notes.has(it.note)) continue
    const p = findItem(vault, it.note && !it.note.includes('/') ? it.note : it.name)
    if (p) it.note = p
    else delete it.note
  }
  for (const sp of g.hero.spells ?? []) {
    if (sp.note && vault.notes.has(sp.note)) continue
    const p = findSpell(vault, sp.name)
    if (p) sp.note = p
    else delete sp.note
  }
  const linkStat = (t: { stat?: string; name: string }): string | undefined => {
    if (t.stat && vault.notes.has(t.stat)) return undefined
    const want = t.stat
    const p = (want && findCreature(vault, want)) || findCreature(vault, t.name.replace(/\s*\d+$/, ''))
    if (p) {
      t.stat = p
      return p
    }
    if (want) missing.push(`Няма статблок „${want}“ в трезора`)
    delete t.stat
    return undefined
  }
  for (const t of g.battle.tokens) {
    if (t.kind === 'pc') continue
    const fresh = linkStat(t)
    if (fresh) fillFromStat(t, statNumbers(vault, fresh))
  }
  for (const m of g.party) {
    const fresh = linkStat(m)
    if (!fresh) continue
    const s = statNumbers(vault, fresh)
    const t = g.battle.tokens.find((k) => k.id === m.id)
    if (t) {
      t.stat = fresh
      if (typeof s.init === 'number') t.initBonus = s.init
    }
  }
  return missing
}

/** HP and initiative bonus from the statblock, for a token the DM added without them. */
function fillFromStat(t: Token, s: ReturnType<typeof statNumbers>) {
  if (typeof s.init === 'number' && t.initBonus === undefined) t.initBonus = s.init
  if (typeof s.hp === 'number' && t.maxHp === 10 && t.hp === 10 && s.hp !== 10) {
    t.maxHp = s.hp
    t.hp = s.hp
  }
  if (typeof s.speed === 'number' && t.speed === 30) t.speed = s.speed
}

// ---------- Reference text for the DM ----------

/** Statblocks of the creatures on the table and the rules of the hero's gear, as prompt sections. */
export function srdRefs(g: GameState, vault: Vault, budget = 7000): { title: string; text: string }[] {
  const out: { title: string; text: string }[] = []
  let used = 0
  const add = (title: string, text: string) => {
    if (!text || used + text.length > budget) return
    used += text.length
    out.push({ title, text })
  }
  // Statblocks: living creatures on the map (foes first), then companions'.
  const stats = new Map<string, string[]>()
  const order = [...g.battle.tokens].sort((a, b) => Number(b.kind === 'foe') - Number(a.kind === 'foe'))
  for (const t of order) {
    if (!t.stat || t.hp <= 0 || t.kind === 'pc') continue
    stats.set(t.stat, [...(stats.get(t.stat) ?? []), t.name])
  }
  for (const m of g.party) if (m.stat && !stats.has(m.stat)) stats.set(m.stat, [m.name])
  for (const [path, who] of [...stats].slice(0, 5)) {
    const title = vault.notes.get(path)?.title ?? path
    add(`Статблок: ${title} (${[...new Set(who)].join(', ')})`, compactStat(vault, path))
  }
  // Conditions in play: the hero's, the tokens', the companions'.
  const conds = new Set<string>()
  const words = [...g.hero.conditions, ...g.battle.tokens.filter((t) => t.hp > 0).map((t) => t.cond), ...g.party.map((m) => m.cond)].join(', ')
  for (const en of conditionNames(words)) conds.add(en)
  if (g.hero.hp === 0) conds.add('Unconscious')
  for (const en of conds) add(`Състояние: ${en}`, conditionText(vault, en))
  if (g.hero.concentration) {
    const p = findSpell(vault, g.hero.concentration)
    if (p) add(`Концентрация: ${g.hero.concentration}`, cleanText(vault.notes.get(p)!.body.replace(/^####\s+/m, '')).slice(0, 900))
  }
  // Gear: weapons with their mastery, then other items with a note (equipped and magic first).
  const masteries = new Set<string>()
  const gear: string[] = []
  const items = [...g.hero.inventory].sort((a, b) => Number(!!b.equipped) - Number(!!a.equipped))
  for (const it of items) {
    if (!it.note) continue
    const w = weaponInfo(vault, it.note)
    if (w) {
      if (w.masteryNote) masteries.add(w.masteryNote)
      continue
    }
    const n = vault.notes.get(it.note)
    if (!n) continue
    const body = cleanText(n.body.replace(/^####\s+/m, '')).replace(/\n+/g, ' ')
    if (body.length > 40) gear.push(`${it.name}: ${body.slice(0, 420)}`)
  }
  for (const p of masteries) {
    const n = vault.notes.get(p)
    if (n) add(`Майсторство на оръжие: ${n.title}`, cleanText(n.body))
  }
  if (gear.length) add('Снаряжение (SRD 2024)', gear.join('\n'))
  return out
}

// ---------- Maps ----------

const MAP_RE = /(^|\/)(maps?|карти)\/|map|карта/i

/** Battle maps the DM may switch to: recent ones, the current map's folder, the maps folder. */
export function mapChoices(g: GameState, vault: Vault, limit = 20): string[] {
  const imgs = vault.images().map((f) => f.path)
  const here = g.battle.map ? g.battle.map.slice(0, g.battle.map.lastIndexOf('/') + 1) : null
  const pick = [
    ...g.recentMaps,
    ...(here ? imgs.filter((p) => p.startsWith(here) && !/-player\./i.test(p)) : []),
    ...imgs.filter((p) => MAP_RE.test(p) && !/-player\./i.test(p)),
  ]
  return [...new Set(pick.filter((p) => imgs.includes(p)))].slice(0, limit)
}

export const mapName = (p: string) => p.split('/').pop()!.replace(/\.\w+$/, '')

/** The map whose file name matches what the DM wrote. */
export function findMap(vault: Vault, name: string): string | undefined {
  const want = norm(name)
  const imgs = vault.images().map((f) => f.path)
  return imgs.find((p) => norm(mapName(p)) === want) ?? imgs.find((p) => norm(mapName(p)).includes(want) && want.length > 3)
}

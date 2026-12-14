import { addLog, COINS, type GameState, type Item, type Money, type Reset, type Resource, type Spell } from '../game/state'

/** What we take from a D&D Beyond character (character-service v5 JSON). */
export interface DdbHero {
  id: number
  name: string
  maxHp: number
  hp: number
  tempHp: number
  ac: number
  speed: number
  initBonus: number
  scores: Record<'СИЛ' | 'ЛОВ' | 'ИЗД' | 'ИНТ' | 'МЪД' | 'ХАР', number>
  level: number
  classes: string
  resources: Resource[]
  conditions: string[]
  prof: number
  saves: Record<string, number>
  skills: Record<string, number>
  weaponProfs: string[]
  duel: number
  inventory: Item[]
  money: Money
  spells: Spell[]
  spellAttack: number
  spellDc: number
}

/** The 18 skills: D&D Beyond slug → Bulgarian name and ability. */
export const SKILLS: [string, string, number][] = [
  ['acrobatics', 'Акробатика', 1], ['animal-handling', 'Работа с животни', 4], ['arcana', 'Магия', 3], ['athletics', 'Атлетика', 0],
  ['deception', 'Измама', 5], ['history', 'История', 3], ['insight', 'Проницателност', 4], ['intimidation', 'Сплашване', 5],
  ['investigation', 'Разследване', 3], ['medicine', 'Медицина', 4], ['nature', 'Природа', 3], ['perception', 'Възприятие', 4],
  ['performance', 'Изпълнение', 5], ['persuasion', 'Убеждаване', 5], ['religion', 'Религия', 3], ['sleight-of-hand', 'Ловкост на ръцете', 1],
  ['stealth', 'Промъкване', 1], ['survival', 'Оцеляване', 4],
]
const BAD_NAME = /^(undefined|null|\?)$/i
const MARTIAL_CLASSES = ['barbarian', 'fighter', 'paladin', 'ranger']

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const STAT_KEYS = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const
const STAT_BG = ['СИЛ', 'ЛОВ', 'ИЗД', 'ИНТ', 'МЪД', 'ХАР'] as const
const CONDITIONS: Record<number, string> = {
  1: 'заслепен', 2: 'омаян', 3: 'оглушен', 4: 'изтощение', 5: 'уплашен', 6: 'сграбчен', 7: 'неспособен',
  8: 'невидим', 9: 'парализиран', 10: 'вкаменен', 11: 'отровен', 12: 'повален', 13: 'обездвижен', 14: 'зашеметен', 15: 'в безсъзнание',
}
/** Spell slots per level by caster level (the multiclass table). */
const SLOTS: number[][] = [
  [], [2], [3], [4, 2], [4, 3], [4, 3, 2], [4, 3, 3], [4, 3, 3, 1], [4, 3, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1], [4, 3, 3, 3, 3, 1, 1, 1, 1], [4, 3, 3, 3, 3, 2, 1, 1, 1], [4, 3, 3, 3, 3, 2, 2, 1, 1],
]
const FULL = ['bard', 'cleric', 'druid', 'sorcerer', 'wizard']
const HALF = ['paladin', 'ranger', 'artificer']
const THIRD_SUB = ['eldritch knight', 'arcane trickster']
const ORDINAL = ['', '1-во', '2-ро', '3-то', '4-то', '5-о', '6-о', '7-о', '8-о', '9-о']

const mod = (score: number) => Math.floor((score - 10) / 2)
const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Pulls the character id out of a URL like dndbeyond.com/characters/174093785 (or a bare id). */
export function characterId(input: string): number | null {
  const m = /(?:characters\/|character\/v5\/character\/)?(\d{5,})/.exec(input.trim())
  return m ? Number(m[1]) : null
}

export const serviceUrl = (id: number) => `https://character-service.dndbeyond.com/character/v5/character/${id}`

function allModifiers(d: Json): Json[] {
  const out: Json[] = []
  for (const list of Object.values((d.modifiers ?? {}) as Record<string, Json[]>)) if (Array.isArray(list)) out.push(...list)
  for (const it of (d.inventory ?? []) as Json[]) if (it.equipped) for (const m of it.definition?.grantedModifiers ?? []) out.push(m)
  return out
}

export function parseDdb(input: string | Json): DdbHero {
  const root: Json = typeof input === 'string' ? JSON.parse(input) : input
  const d: Json = root.data ?? root
  if (!Array.isArray(d.stats) || !Array.isArray(d.classes)) throw new Error('Това не прилича на JSON на герой от D&D Beyond.')
  const mods = allModifiers(d)
  const sum = (type: string, sub: string) => mods.filter((m) => m.type === type && m.subType === sub).reduce((s, m) => s + n(m.value), 0)

  const scores = STAT_KEYS.map((key, i) => {
    const id = i + 1
    const over = n(d.overrideStats?.find((s: Json) => s.id === id)?.value, NaN)
    if (Number.isFinite(over)) return over
    const base = n(d.stats.find((s: Json) => s.id === id)?.value, 10)
    const bonus = n(d.bonusStats?.find((s: Json) => s.id === id)?.value)
    return base + bonus + sum('bonus', `${key}-score`)
  })
  const [, dex, con] = scores.map(mod)

  const level = (d.classes as Json[]).reduce((s, c) => s + n(c.level), 0)
  const maxHp = n(d.overrideHitPoints, NaN) || n(d.baseHitPoints) + n(d.bonusHitPoints) + con * level + sum('bonus', 'hit-points-per-level') * level
  const hp = Math.max(0, maxHp - n(d.removedHitPoints))

  // Armor class: worn armor (+DEX for light, up to +2 for medium), shield, bonuses; else 10 + DEX.
  const worn = (d.inventory ?? []).filter((i: Json) => i.equipped && i.definition?.filterType === 'Armor')
  const body = worn.find((i: Json) => [1, 2, 3].includes(i.definition.armorTypeId))
  const shield = worn.find((i: Json) => i.definition.armorTypeId === 4)
  let ac = 10 + dex
  if (body) {
    const t = body.definition.armorTypeId
    ac = n(body.definition.armorClass, 10) + (t === 1 ? dex : t === 2 ? Math.min(2, dex) : 0)
  }
  if (shield) ac += n(shield.definition.armorClass, 2)
  ac += sum('bonus', 'armor-class')
  const overAc = n(d.characterValues?.find((v: Json) => v.typeId === 1)?.value, NaN)
  if (Number.isFinite(overAc)) ac = overAc

  const speed = n(d.race?.weightSpeeds?.normal?.walk, 30) + sum('bonus', 'speed') + sum('bonus', 'unarmored-movement')
  const initBonus = dex + sum('bonus', 'initiative')
  const prof = 2 + Math.floor((Math.max(1, level) - 1) / 4)

  // Limited-use features (actions of every source) and spells with their own uses.
  const resources: Resource[] = []
  const reset = (t: number): Reset => (t === 1 ? 'short' : t === 2 || t === 3 ? 'long' : 'none')
  const addUse = (name: string | undefined, lu: Json | null | undefined) => {
    if (!lu || !name || name === 'undefined' || name === 'null') return
    let max = n(lu.maxUses)
    if (lu.useProficiencyBonus) max = lu.proficiencyBonusOperator === 2 ? max * prof : prof
    if (lu.statModifierUsesId) max = Math.max(1, mod(scores[lu.statModifierUsesId - 1] ?? 10))
    if (max <= 0 || resources.some((r) => r.name === name)) return
    resources.push({ name, max, cur: Math.max(0, max - n(lu.numberUsed)), reset: reset(n(lu.resetType)) })
  }
  // The name is on the entry itself or, for most spells, only in its definition.
  const nameOf = (x: Json): string | undefined => {
    const v = x?.name ?? x?.definition?.name
    return typeof v === 'string' && v.trim() ? v.trim() : undefined
  }
  for (const list of Object.values((d.actions ?? {}) as Record<string, Json[]>)) for (const a of list ?? []) addUse(nameOf(a), a.limitedUse)
  for (const list of Object.values((d.spells ?? {}) as Record<string, Json[]>)) for (const s of list ?? []) addUse(nameOf(s), s.limitedUse)

  // Spell slots from the class levels (D&D Beyond does not store the totals).
  let casterLevel = 0
  let pactLevel = 0
  for (const c of d.classes as Json[]) {
    const cls = String(c.definition?.name ?? '').toLowerCase()
    const sub = String(c.subclassDefinition?.name ?? '').toLowerCase()
    const lv = n(c.level)
    if (FULL.includes(cls)) casterLevel += lv
    else if (HALF.includes(cls)) casterLevel += Math.ceil(lv / 2)
    else if (THIRD_SUB.includes(sub)) casterLevel += Math.floor(lv / 3)
    else if (cls === 'warlock') pactLevel = lv
  }
  const slots = SLOTS[Math.min(20, casterLevel)] ?? []
  slots.forEach((count, i) => {
    const used = n((d.spellSlots as Json[] | undefined)?.find((s) => s.level === i + 1)?.used)
    resources.push({ name: `Клетки ${ORDINAL[i + 1]} ниво`, max: count, cur: Math.max(0, count - used), reset: 'long' })
  })
  if (pactLevel) {
    const count = pactLevel === 1 ? 1 : pactLevel < 11 ? 2 : pactLevel < 17 ? 3 : 4
    const lvl = Math.min(5, Math.ceil(pactLevel / 2))
    const used = n((d.pactMagic as Json[] | undefined)?.find((s) => s.level === lvl)?.used)
    resources.push({ name: `Клетки на пакта (${ORDINAL[lvl]} ниво)`, max: count, cur: Math.max(0, count - used), reset: 'short' })
  }

  // Saving throws and skills: ability modifier, plus proficiency (doubled for expertise), plus flat bonuses.
  const has = (type: string, sub: string) => mods.some((m) => m.type === type && m.subType === sub)
  const saves: Record<string, number> = {}
  STAT_KEYS.forEach((key, i) => {
    saves[STAT_BG[i]] = mod(scores[i]) + (has('proficiency', `${key}-saving-throws`) ? prof : 0) + sum('bonus', `${key}-saving-throws`) + sum('bonus', 'saving-throws')
  })
  const jack = has('half-proficiency', 'ability-checks')
  const skills: Record<string, number> = {}
  for (const [slug, bg, ab] of SKILLS) {
    const p = has('expertise', slug) ? prof * 2 : has('proficiency', slug) ? prof : jack || has('half-proficiency', slug) ? Math.floor(prof / 2) : 0
    skills[bg] = mod(scores[ab]) + p + sum('bonus', slug) + sum('bonus', 'ability-checks')
  }
  const weaponProfs = ['simple', 'martial'].filter((c) => has('proficiency', `${c}-weapons`))
  if (!weaponProfs.length) {
    weaponProfs.push('simple')
    if ((d.classes as Json[]).some((c) => MARTIAL_CLASSES.includes(String(c.definition?.name ?? '').toLowerCase()))) weaponProfs.push('martial')
  }
  const duel = sum('damage', 'one-handed-melee-attacks')
  const inventory: Item[] = ((d.inventory ?? []) as Json[])
    .filter((i) => i.definition?.name)
    .map((i) => ({ name: String(i.definition.name), qty: Math.max(1, n(i.quantity, 1)), ...(i.equipped ? { equipped: true } : {}) }))
  const money = Object.fromEntries(COINS.map((k) => [k, n(d.currencies?.[k])])) as unknown as Money

  // Spells: class lists, plus species/feat/item spells (those with their own uses can be cast for free).
  const castId = (d.classes as Json[]).map((c) => n(c.subclassDefinition?.spellCastingAbilityId) || n(c.definition?.spellCastingAbilityId)).find((x) => x > 0)
  const castMod = castId ? mod(scores[castId - 1]) : Math.max(mod(scores[3]), mod(scores[4]), mod(scores[5]))
  const spells: Spell[] = []
  const addSpell = (x: Json, source: string) => {
    const def: Json = x?.definition ?? {}
    const name = nameOf(x)
    if (!name || spells.some((sp) => sp.name.toLowerCase() === name.toLowerCase())) return
    const saveId = n(def.saveDcAbilityId)
    spells.push({
      name,
      level: n(def.level ?? x.level),
      ...(def.concentration ? { conc: true } : {}),
      ...(def.ritual ? { ritual: true } : {}),
      ...(n(def.attackType) > 0 ? { attack: true } : {}),
      ...(saveId >= 1 && saveId <= 6 ? { save: STAT_BG[saveId - 1] } : {}),
      ...(x.limitedUse && resources.some((r) => r.name === name) ? { free: name } : {}),
      source,
    })
  }
  for (const c of (d.classSpells ?? []) as Json[]) for (const sp of c.spells ?? []) addSpell(sp, 'клас')
  const SRC: Record<string, string> = { race: 'вид', class: 'клас', feat: 'черта', item: 'предмет', background: 'произход' }
  for (const [k, list] of Object.entries((d.spells ?? {}) as Record<string, Json[]>)) for (const sp of list ?? []) addSpell(sp, SRC[k] ?? k)
  spells.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))

  const conditions = ((d.conditions ?? []) as Json[]).map((c) => (c.id === 4 ? `изтощение ${n(c.level, 1)}` : CONDITIONS[c.id])).filter(Boolean) as string[]

  return {
    id: n(d.id),
    name: String(d.name ?? 'Герой'),
    maxHp, hp, tempHp: n(d.temporaryHitPoints), ac, speed, initBonus,
    scores: Object.fromEntries(STAT_BG.map((k, i) => [k, scores[i]])) as DdbHero['scores'],
    level,
    classes: (d.classes as Json[]).map((c) => `${c.definition?.name ?? '?'}${c.subclassDefinition?.name ? ` (${c.subclassDefinition.name})` : ''} ${c.level}`).join(' / '),
    resources,
    conditions,
    prof, saves, skills, weaponProfs, duel, inventory, money,
    spells, spellAttack: prof + castMod, spellDc: 8 + prof + castMod,
  }
}

/** "Unseen Servant (безплатно)" and "Unseen Servant" are the same resource. */
const baseName = (s: string) => s.replace(/\s*\(.*?\)\s*$/, '').trim().toLowerCase()
const sameResource = (a: string, b: string) => baseName(a) === baseName(b)

/** The table keeps its own name for the hero (often written in Cyrillic) unless it is the default. */
export const keepsName = (game: GameState) => !!game.hero.name.trim() && game.hero.name !== 'Герой'

/** Short description of the differences, for a preview before importing. */
export function diffHero(game: GameState, h: DdbHero): string[] {
  const cur = game.hero
  const out: string[] = []
  if (cur.name !== h.name && !keepsName(game)) out.push(`Име: ${cur.name} → ${h.name}`)
  if (cur.maxHp !== h.maxHp) out.push(`Макс. HP: ${cur.maxHp} → ${h.maxHp}`)
  if (cur.hp !== h.hp) out.push(`HP: ${cur.hp} → ${h.hp}`)
  if (cur.ac !== h.ac) out.push(`AC: ${cur.ac} → ${h.ac}`)
  if (cur.speed !== h.speed) out.push(`Скорост: ${cur.speed} → ${h.speed}`)
  if ((cur.initBonus ?? 0) !== h.initBonus) out.push(`Инициатива: ${fmt(cur.initBonus ?? 0)} → ${fmt(h.initBonus)}`)
  const newItems = h.inventory.filter((i) => !cur.inventory.some((x) => x.name.toLowerCase() === i.name.toLowerCase()))
  if (newItems.length) out.push('Снаряжение: ' + newItems.map((i) => i.name + (i.qty > 1 ? ' ×' + i.qty : '')).join(', '))
  if (COINS.some((k) => cur.money[k] !== h.money[k]) && COINS.every((k) => !cur.money[k])) out.push('Пари: ' + COINS.filter((k) => h.money[k]).map((k) => `${h.money[k]} ${k.toUpperCase()}`).join(', '))
  if (!cur.skills) out.push('Умения, спасителни хвърляния и атаки за хвърляне с един клик')
  if (h.spells.length && (cur.spells?.length ?? 0) !== h.spells.length) out.push(`Заклинания: ${h.spells.length} (атака ${fmt(h.spellAttack)}, DC ${h.spellDc})`)
  if (cur.level !== h.level) out.push(`Ниво: ${cur.level ?? '?'} → ${h.level}`)
  for (const r of h.resources) {
    const old = cur.resources.find((x) => sameResource(x.name, r.name))
    if (!old) out.push(`Нов ресурс: ${r.name} ${r.cur}/${r.max}`)
    else if (old.cur !== r.cur || old.max !== r.max) out.push(`${r.name}: ${old.cur}/${old.max} → ${r.cur}/${r.max}`)
  }
  return out
}

const fmt = (v: number) => (v >= 0 ? '+' + v : String(v))

/**
 * Copies the sheet into the game. Resources with the same name are replaced;
 * resources that exist only on the table are kept. HP and uses come from the sheet.
 */
export function importHero(game: GameState, h: DdbHero) {
  const g = game.hero
  const oldName = g.name
  if (!keepsName(game)) g.name = h.name
  g.maxHp = h.maxHp
  g.hp = h.hp
  g.tempHp = h.tempHp
  g.ac = h.ac
  g.speed = h.speed
  g.initBonus = h.initBonus
  g.ddbId = h.id
  g.resources = g.resources.filter((r) => !BAD_NAME.test(r.name))
  for (const r of h.resources) {
    const i = g.resources.findIndex((x) => sameResource(x.name, r.name))
    if (i >= 0) g.resources[i] = { ...r, name: g.resources[i].name } // keep the table's wording
    else g.resources.push(r)
  }
  for (const c of h.conditions) if (!g.conditions.includes(c)) g.conditions.push(c)
  g.level = h.level
  // Spells: the sheet's list, keeping the vault links already found.
  g.spells = h.spells.map((sp) => ({ ...sp, ...(g.spells?.find((o) => o.name === sp.name)?.note ? { note: g.spells!.find((o) => o.name === sp.name)!.note } : {}) }))
  if (h.spells.length) {
    g.spellAttack = h.spellAttack
    g.spellDc = h.spellDc
  }
  g.scores = { ...h.scores }
  g.prof = h.prof
  g.saves = h.saves
  g.skills = h.skills
  g.weaponProfs = h.weaponProfs
  if (h.duel) g.duel = h.duel
  else delete g.duel
  // Items: the sheet's items are added or re-equipped; items gained in play stay.
  for (const it of h.inventory) {
    const old = g.inventory.find((x) => x.name.toLowerCase() === it.name.toLowerCase())
    if (old) {
      if (it.equipped) old.equipped = true
      else delete old.equipped
    } else g.inventory.push({ ...it })
  }
  // Money from the sheet only while the table has none (afterwards the DM keeps it).
  if (COINS.every((k) => !g.money[k])) g.money = { ...h.money }
  const pc = game.battle.tokens.find((t) => t.kind === 'pc' && (t.name === oldName || t.name === h.name))
  if (pc) {
    pc.name = g.name
    pc.hp = h.hp
    pc.maxHp = h.maxHp
    pc.speed = h.speed
    pc.initBonus = h.initBonus
  }
  addLog(game, `${g.name}: данните са внесени от D&D Beyond`)
}

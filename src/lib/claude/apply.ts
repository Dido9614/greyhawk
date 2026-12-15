import { addDays, dateText, parseGhDate } from '../game/extras'
import { sameRumor } from '../game/adventure'
import { addCompanion, addLog, parseDowntime, changeItems, changeMoney, clearDeathIfUp, COINS, concentrationCheck, d20, ensurePartyTokens, moneyText, newTokenId, removeCompanion, setCompanionHp, setMap, type Companion, type GameState, type Money, type Quest, type RollRequest, type Token, type TokenKind } from '../game/state'

export interface Changes {
  scene?: string
  location?: string
  objective?: string
  quests?: Quest[]
  xp?: number
  roll?: RollRequest | null
  join?: (Partial<Companion> & { name: string })[]
  leave?: string[]
  party?: Record<string, Partial<Pick<Companion, 'hp' | 'cond' | 'role' | 'ac' | 'maxHp' | 'bond' | 'bondNote' | 'stat'>>>
  gain?: ItemChange[]
  lose?: ItemChange[]
  money?: Partial<Record<keyof Money, number>>
  /** File name of a battle map in the vault (the site turns it into a path before applying). */
  map?: string
  hero?: { hp?: number; tempHp?: number; conditions?: string[]; resources?: Record<string, number>; concentration?: string | null; death?: { s?: number; f?: number } }
  travel?: { on?: boolean; day?: number; dest?: string }
  /** Time passing ("days") or a date to set ("4 Growfest 576"). */
  time?: { days?: number; date?: string }
  /** Clues from "Тайни и улики" the hero just found (a few words of each). */
  clues?: string[]
  factions?: Record<string, { rep?: number; why?: string }>
  /** The numbered area of the map the hero is in now ("5"), or null when outside the key. */
  area?: string | null
  /** What an NPC now remembers or feels about the hero. */
  npc?: Record<string, { att?: string; note?: string }>
  /** Rumours the hero just heard (a sentence each). */
  rumors?: string[]
  downtime?: { mop?: number; days?: number; training?: { name: string; done?: number; total?: number } | null }
  tokens?: Record<string, Partial<Pick<Token, 'x' | 'y' | 'hp' | 'maxHp' | 'cond' | 'hidden' | 'name' | 'speed'>>>
  add?: Partial<Token>[]
  remove?: string[]
  round?: number
  init?: Record<string, number>
  turn?: string | null
  log?: string[]
  journal?: string
}

export interface ItemChange {
  name: string
  qty?: number
  /** English SRD name, when the item is named differently in the story. */
  srd?: string
  note?: string
}

const FENCE_OPEN = /```[ \t]*(игра|json|game)?[ \t]*\r?\n(?=\s*\{)/gi

/**
 * Removes every state block from a DM text: closed ones, and a final one that was never
 * closed (the reply was cut, or Claude forgot the closing fence). Used for display too.
 */
export function stripStateBlocks(text: string): string {
  let out = text.replace(/```[ \t]*(игра|json|game)?[ \t]*\r?\n\s*\{[\s\S]*?```/gi, '')
  const open = [...out.matchAll(FENCE_OPEN)].at(-1)
  if (open && !out.slice(open.index! + open[0].length).includes('```')) out = out.slice(0, open.index)
  // Also a bare ```игра fence with nothing usable after it.
  out = out.replace(/```[ \t]*игра[ \t]*\s*$/i, '')
  return out.replace(/\n{3,}/g, '\n\n').trim()
}

/** Finds the ```игра block (or the last JSON block) in a DM reply and parses it. */
export function extractChanges(reply: string): { changes: Changes | null; error?: string; narrative: string } {
  const narrative = stripStateBlocks(reply)
  const blocks = [...reply.matchAll(/```[ \t]*(игра|json|game)?[ \t]*\r?\n([\s\S]*?)```/gi)]
  let body = (blocks.filter((b) => (b[1] ?? '').toLowerCase() === 'игра').at(-1) ?? blocks.filter((b) => /^\s*\{/.test(b[2])).at(-1))?.[2]
  let unclosed = false
  if (!body) {
    const open = [...reply.matchAll(FENCE_OPEN)].at(-1)
    if (!open) return { changes: null, narrative }
    body = reply.slice(open.index! + open[0].length)
    unclosed = true
  }
  try {
    const raw = JSON.parse(body.trim())
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { changes: null, error: 'Блокът с промените не е JSON обект.', narrative }
    return { changes: raw as Changes, narrative }
  } catch (e) {
    return {
      changes: null,
      error: unclosed ? 'Блокът с промените е отрязан, затова масата не е обновена от този ход.' : 'Блокът с промените не е валиден JSON: ' + (e as Error).message,
      narrative,
    }
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const signedBond = (n: number) => (n > 0 ? '+' + n : String(n))

/** Human-readable list of what applying the changes will do. */
export function describe(game: GameState, c: Changes): string[] {
  const out: string[] = []
  const h = game.hero
  if (typeof c.scene === 'string' && c.scene.trim()) out.push('Нова сцена: ' + c.scene.trim())
  if (typeof c.location === 'string' && c.location.trim() && c.location.trim() !== game.location) out.push('Място: ' + c.location.trim())
  if (typeof c.objective === 'string' && c.objective.trim() !== game.objective) out.push('Цел: ' + (c.objective.trim() || 'няма'))
  if (Array.isArray(c.quests)) {
    for (const q of c.quests) {
      const old = game.quests.find((x) => x.text === q?.text)
      if (!old) out.push('Нов куест: ' + q.text)
      else if (!old.done && q.done) out.push('Изпълнен куест: ' + q.text)
    }
  }
  if (isNum(c.xp) && c.xp) out.push(`${c.xp > 0 ? '+' : ''}${c.xp} XP`)
  if (c.roll && typeof c.roll.formula === 'string') out.push(`Хвърли: ${c.roll.label ?? ''} ${c.roll.formula}${c.roll.mode === 'adv' ? ' с предимство' : c.roll.mode === 'dis' ? ' с неизгода' : ''}`.replace(/\s+/g, ' '))
  if (c.hero) {
    if (isNum(c.hero.hp) && c.hero.hp !== h.hp) out.push(`${h.name}: HP ${h.hp} → ${c.hero.hp}`)
    if (isNum(c.hero.tempHp) && c.hero.tempHp !== h.tempHp) out.push(`${h.name}: временни HP ${h.tempHp} → ${c.hero.tempHp}`)
    if (Array.isArray(c.hero.conditions)) out.push(`${h.name}: състояния → ${c.hero.conditions.join(', ') || 'няма'}`)
    for (const [k, v] of Object.entries(c.hero.resources ?? {})) {
      const r = h.resources.find((x) => x.name.toLowerCase() === k.toLowerCase())
      out.push(r ? `${r.name}: ${r.cur} → ${v}` : `Непознат ресурс „${k}“ (ще бъде пропуснат)`)
    }
  }
  for (const [id, t] of Object.entries(c.tokens ?? {})) {
    const cur = game.battle.tokens.find((k) => k.id === id)
    if (!cur) {
      out.push(`Няма жетон „${id}“ (ще бъде пропуснат)`)
      continue
    }
    const bits: string[] = []
    if (isNum(t.x) || isNum(t.y)) bits.push(`отива на (${t.x ?? cur.x},${t.y ?? cur.y})`)
    if (isNum(t.hp)) bits.push(`HP ${cur.hp} → ${t.hp}`)
    if (typeof t.cond === 'string') bits.push(`състояния: ${t.cond || 'няма'}`)
    if (typeof t.hidden === 'boolean') bits.push(t.hidden ? 'скрит' : 'видим')
    if (bits.length) out.push(`${cur.name}: ${bits.join(', ')}`)
  }
  for (const j of c.join ?? []) if (j?.name) out.push(`${j.name} се присъединява към групата`)
  for (const id of c.leave ?? []) {
    const m = game.party.find((x) => x.id === id)
    out.push(m ? `${m.name} напуска групата` : `Няма спътник „${id}“`)
  }
  for (const [id, p] of Object.entries(c.party ?? {})) {
    const m = game.party.find((x) => x.id === id)
    if (!m) {
      out.push(`Няма спътник „${id}“ (ще бъде пропуснат)`)
      continue
    }
    const bits: string[] = []
    if (isNum(p.hp) && p.hp !== m.hp) bits.push(`HP ${m.hp} → ${p.hp}`)
    if (typeof p.cond === 'string' && p.cond !== m.cond) bits.push(`състояния: ${p.cond || 'няма'}`)
    if (isNum(p.bond) && p.bond !== (m.bond ?? 0)) bits.push(`отношение ${signedBond(m.bond ?? 0)} → ${signedBond(p.bond)}${p.bondNote ? ` (${p.bondNote})` : ''}`)
    if (bits.length) out.push(`${m.name}: ${bits.join(', ')}`)
  }
  for (const a of c.add ?? []) out.push(`Нов жетон: ${a.name ?? '?'} в (${a.x ?? 0},${a.y ?? 0})${a.stat ? ` (статблок ${a.stat.split('/').pop()!.replace(/\.md$/, '')})` : ''}`)
  for (const it of c.gain ?? []) if (it?.name) out.push(`Получаваш: ${it.name}${(it.qty ?? 1) !== 1 ? ' ×' + it.qty : ''}`)
  for (const it of c.lose ?? []) {
    if (!it?.name) continue
    const has = game.hero.inventory.some((i) => i.name.toLowerCase() === it.name.trim().toLowerCase())
    out.push(has ? `Губиш: ${it.name}${(it.qty ?? 1) !== 1 ? ' ×' + it.qty : ''}` : `Няма „${it.name}“ в инвентара`)
  }
  if (c.money && typeof c.money === 'object') {
    const parts = COINS.filter((k) => isNum(c.money![k]) && c.money![k]).map((k) => `${c.money![k]! > 0 ? '+' : ''}${c.money![k]} ${k.toUpperCase()}`)
    if (parts.length) out.push('Пари: ' + parts.join(', '))
  }
  if (c.hero?.concentration) out.push(`Концентрация: ${c.hero.concentration}`)
  if (c.time?.date && parseGhDate(c.time.date)) out.push('Дата: ' + dateText(parseGhDate(c.time.date, game.date?.year)!))
  else if (isNum(c.time?.days) && c.time!.days! > 0) out.push(`Минават ${c.time!.days} ${c.time!.days === 1 ? 'ден' : 'дни'}`)
  for (const cl of c.clues ?? []) if (typeof cl === 'string' && cl.trim()) out.push('Улика: ' + cl.trim())
  if (typeof c.area === 'string' && c.area && c.area !== game.area) out.push('Зона: ' + c.area)
  for (const [name, m] of Object.entries(c.npc ?? {})) {
    if (!m || typeof m !== 'object') continue
    if (m.att && m.att !== game.npcs?.[name]?.att) out.push(`${name}: ${m.att}`)
    if (m.note) out.push(`${name} помни: ${m.note}`)
  }
  for (const r of c.rumors ?? []) if (typeof r === 'string' && r.trim() && !(game.rumors ?? []).some((x) => sameRumor(x.text, r))) out.push('Слух: ' + r.trim())
  for (const [name, f] of Object.entries(c.factions ?? {})) {
    if (!f || !isNum(f.rep)) continue
    const old = game.factions?.[name]?.rep ?? 0
    if (f.rep !== old) out.push(`${name}: репутация ${old > 0 ? '+' + old : old} → ${f.rep > 0 ? '+' + f.rep : f.rep}${f.why ? ` (${f.why})` : ''}`)
  }
  if (c.downtime?.mop !== undefined && c.downtime.mop !== (game.downtime?.mop ?? 0)) out.push(`MoP: ${game.downtime?.mop ?? 0} → ${c.downtime.mop}`)
  if (c.downtime?.training?.name) out.push(`Обучение: ${c.downtime.training.name} ${c.downtime.training.done ?? 0}/${c.downtime.training.total ?? '?'} дни`)
  if (c.travel?.on === false && game.travel?.on) out.push('Пътуването свърши')
  if (typeof c.map === 'string' && c.map && c.map !== game.battle.map) out.push('Нова карта: ' + c.map.split('/').pop()!.replace(/\.\w+$/, ''))
  for (const id of c.remove ?? []) {
    const cur = game.battle.tokens.find((k) => k.id === id)
    out.push(cur ? `Маха се: ${cur.name}` : `Няма жетон „${id}“ за махане`)
  }
  if (isNum(c.round) && c.round !== game.battle.round) out.push(`Рунд ${game.battle.round} → ${c.round}`)
  for (const [id, v] of Object.entries(c.init ?? {})) {
    const cur = game.battle.tokens.find((k) => k.id === id) ?? (c.add ?? []).find((a) => a.id === id) ?? (c.join ?? []).find((a) => a?.id === id)
    out.push(cur ? `Инициатива на ${cur.name}: ${v}` : `Няма жетон „${id}“ за инициатива`)
  }
  if (typeof c.turn === 'string' && c.turn !== game.battle.turn) {
    const cur = game.battle.tokens.find((k) => k.id === c.turn) ?? (c.add ?? []).find((a) => a.id === c.turn) ?? (c.join ?? []).find((a) => a?.id === c.turn)
    out.push(cur ? `На ход: ${cur.name}` : `Няма жетон „${c.turn}“ за ход`)
  }
  if (typeof c.journal === 'string' && c.journal.trim()) out.push('Запис в хрониката')
  return out
}

const KINDS: TokenKind[] = ['pc', 'foe', 'ally', 'npc']
const COLORS: Record<TokenKind, string> = { pc: '#4f9cf0', foe: '#d94a3d', ally: '#4fb07c', npc: '#c9a24a' }

/** Applies the changes in place. Unknown ids and resources are skipped. */
export function applyChanges(game: GameState, c: Changes) {
  const h = game.hero
  if (typeof c.scene === 'string' && c.scene.trim()) game.scene = c.scene.trim()
  if (typeof c.location === 'string' && c.location.trim()) game.location = c.location.trim()
  if (typeof c.objective === 'string') game.objective = c.objective.trim()
  if (Array.isArray(c.quests)) game.quests = c.quests.filter((q) => q && typeof q.text === 'string' && q.text.trim()).map((q) => ({ text: q.text.trim(), done: q.done === true }))
  if (isNum(c.xp) && c.xp) {
    h.xp = Math.max(0, (h.xp ?? 0) + Math.round(c.xp))
    addLog(game, `${h.name}: ${c.xp > 0 ? '+' : ''}${c.xp} XP (общо ${h.xp})`)
  }
  game.roll = c.roll && typeof c.roll.formula === 'string'
    ? { label: String(c.roll.label ?? 'Хвърляне'), formula: c.roll.formula, ...(c.roll.mode === 'adv' || c.roll.mode === 'dis' ? { mode: c.roll.mode } : {}) }
    : null
  if (c.hero) {
    const hpBefore = h.hp + h.tempHp
    if (isNum(c.hero.hp)) h.hp = Math.max(0, Math.min(h.maxHp, Math.round(c.hero.hp)))
    if (isNum(c.hero.tempHp)) h.tempHp = Math.max(0, Math.round(c.hero.tempHp))
    if (Array.isArray(c.hero.conditions)) h.conditions = c.hero.conditions.map(String).filter(Boolean)
    for (const [k, v] of Object.entries(c.hero.resources ?? {})) {
      const r = h.resources.find((x) => x.name.toLowerCase() === k.toLowerCase())
      if (r && isNum(v)) r.cur = Math.max(0, Math.min(r.max, Math.round(v)))
    }
    const pc = game.battle.tokens.find((t) => t.kind === 'pc' && t.name === h.name)
    if (pc) pc.hp = h.hp
    if (c.hero.concentration === null || c.hero.concentration === '') delete h.concentration
    else if (typeof c.hero.concentration === 'string') h.concentration = c.hero.concentration
    if (c.hero.death && typeof c.hero.death === 'object') {
      h.death = { s: Math.max(0, Math.min(3, Math.round(c.hero.death.s ?? h.death?.s ?? 0))), f: Math.max(0, Math.min(3, Math.round(c.hero.death.f ?? h.death?.f ?? 0))) }
    }
    clearDeathIfUp(game)
    const lost = hpBefore - (h.hp + h.tempHp)
    // The DM hurt a concentrating hero and asked for nothing else: the site asks for the save.
    if (lost > 0 && !(c.roll && typeof c.roll.formula === 'string')) concentrationCheck(game, lost)
  }
  if (c.area === null) delete game.area
  else if (typeof c.area === 'string' && c.area.trim()) game.area = c.area.trim().slice(0, 20)
  for (const [name, m] of Object.entries(c.npc ?? {})) {
    if (!m || typeof m !== 'object' || !name.trim()) continue
    game.npcs ??= {}
    // Read back through the game object: with reactive state the new value is a wrapped copy.
    const all = game.npcs
    const cur = all[name] ?? { notes: [] }
    if (typeof m.att === 'string' && m.att.trim()) cur.att = m.att.trim().slice(0, 80)
    if (typeof m.note === 'string' && m.note.trim() && !cur.notes.includes(m.note.trim())) cur.notes = [...cur.notes, m.note.trim().slice(0, 200)].slice(-8)
    all[name] = cur
  }
  for (const r of c.rumors ?? []) {
    if (typeof r !== 'string' || !r.trim()) continue
    game.rumors ??= []
    const list = game.rumors
    if (!list.some((x) => sameRumor(x.text, r))) {
      list.push({ text: r.trim().slice(0, 400) })
      addLog(game, 'Слух: ' + r.trim().slice(0, 120))
    }
  }
  if (c.time && typeof c.time === 'object') {
    const set = typeof c.time.date === 'string' ? parseGhDate(c.time.date, game.date?.year) : null
    if (set) game.date = set
    else if (isNum(c.time.days) && c.time.days > 0) game.date = addDays(game.date ?? { year: 576, doy: 1 }, Math.round(c.time.days))
    if (game.date && (set || isNum(c.time.days))) addLog(game, 'Дата: ' + dateText(game.date))
  }
  for (const [name, f] of Object.entries(c.factions ?? {})) {
    if (!f || typeof f !== 'object' || !name.trim()) continue
    game.factions ??= {}
    const all = game.factions
    const cur = all[name] ?? { rep: 0 }
    const rep = isNum(f.rep) ? Math.max(-3, Math.min(3, Math.round(f.rep))) : cur.rep
    if (rep !== cur.rep) addLog(game, `${name}: репутация ${cur.rep > 0 ? '+' + cur.rep : cur.rep} → ${rep > 0 ? '+' + rep : rep}${f.why ? ` (${f.why})` : ''}`)
    all[name] = { ...cur, rep, ...(typeof f.why === 'string' && f.why ? { why: f.why.slice(0, 200) } : {}) }
  }
  if (c.downtime && typeof c.downtime === 'object') {
    const before = game.downtime
    game.downtime = parseDowntime(c.downtime as never, before ?? { mop: 0, days: 0 })
    const d = game.downtime
    if (d.mop !== (before?.mop ?? 0)) addLog(game, `MoP: ${before?.mop ?? 0} → ${d.mop}`)
    if (d.training && (d.training.done !== before?.training?.done || d.training.name !== before?.training?.name)) addLog(game, `Обучение: ${d.training.name} ${d.training.done}/${d.training.total} дни`)
  }
  if (c.travel && typeof c.travel === 'object') {
    game.travel ??= { on: false, day: 1, dest: '' }
    const t = game.travel
    if (typeof c.travel.on === 'boolean') t.on = c.travel.on
    if (isNum(c.travel.day)) t.day = Math.max(1, Math.round(c.travel.day))
    if (typeof c.travel.dest === 'string') t.dest = c.travel.dest
  }
  for (const [id, t] of Object.entries(c.tokens ?? {})) {
    const cur = game.battle.tokens.find((k) => k.id === id)
    if (!cur) continue
    if (isNum(t.x)) cur.x = Math.round(t.x)
    if (isNum(t.y)) cur.y = Math.round(t.y)
    if (isNum(t.maxHp)) cur.maxHp = Math.max(1, Math.round(t.maxHp))
    if (isNum(t.hp)) cur.hp = Math.max(0, Math.min(cur.maxHp, Math.round(t.hp)))
    if (isNum(t.speed)) cur.speed = t.speed
    if (typeof t.cond === 'string') cur.cond = t.cond
    if (typeof t.name === 'string' && t.name.trim()) cur.name = t.name.trim()
    if (typeof t.hidden === 'boolean') cur.hidden = t.hidden || undefined
    if (cur.kind === 'pc' && cur.name === h.name && isNum(t.hp)) h.hp = cur.hp
    const comp = game.party.find((m) => m.id === id)
    if (comp && isNum(t.hp)) comp.hp = cur.hp
  }
  for (const j of c.join ?? []) {
    if (!j?.name || game.party.some((m) => m.name === j.name.trim())) continue
    const hp = isNum(j.hp) ? j.hp : isNum(j.maxHp) ? j.maxHp : 10
    addCompanion(game, { id: typeof j.id === 'string' ? j.id : undefined, name: j.name, role: typeof j.role === 'string' ? j.role : '', hp, maxHp: isNum(j.maxHp) ? j.maxHp : hp, ac: isNum(j.ac) ? j.ac : 12, note: typeof j.note === 'string' ? j.note : undefined })
    const m = game.party.at(-1)!
    if (typeof j.stat === 'string' && j.stat) {
      m.stat = j.stat
      const t = game.battle.tokens.find((k) => k.id === m.id)
      if (t) t.stat = j.stat
    }
    if (isNum(j.bond)) m.bond = Math.max(-3, Math.min(3, Math.round(j.bond)))
  }
  for (const id of c.leave ?? []) removeCompanion(game, id, true)
  for (const [id, p] of Object.entries(c.party ?? {})) {
    const m = game.party.find((x) => x.id === id)
    if (!m) continue
    if (isNum(p.maxHp)) m.maxHp = Math.max(1, Math.round(p.maxHp))
    if (isNum(p.hp)) setCompanionHp(game, id, p.hp)
    if (typeof p.cond === 'string') {
      m.cond = p.cond
      const t = game.battle.tokens.find((k) => k.id === id)
      if (t) t.cond = p.cond
    }
    if (typeof p.role === 'string') m.role = p.role
    if (isNum(p.ac)) m.ac = p.ac
    if (isNum(p.bond)) {
      const b = Math.max(-3, Math.min(3, Math.round(p.bond)))
      if (b !== (m.bond ?? 0)) addLog(game, `${m.name}: отношение ${signedBond(m.bond ?? 0)} → ${signedBond(b)}${typeof p.bondNote === 'string' && p.bondNote ? ` (${p.bondNote})` : ''}`)
      m.bond = b
    }
    if (typeof p.bondNote === 'string') m.bondNote = p.bondNote.slice(0, 200)
    if (typeof p.stat === 'string' && p.stat) m.stat = p.stat
  }
  for (const a of c.add ?? []) {
    const name = String(a.name ?? 'Нов').trim() || 'Нов'
    const kind = KINDS.includes(a.kind as TokenKind) ? (a.kind as TokenKind) : 'foe'
    const id = a.id && !game.battle.tokens.some((t) => t.id === a.id) ? String(a.id) : newTokenId(game, name)
    const maxHp = isNum(a.maxHp) ? a.maxHp : isNum(a.hp) ? a.hp : 10
    game.battle.tokens.push({
      id, name, kind,
      x: isNum(a.x) ? Math.round(a.x) : 0,
      y: isNum(a.y) ? Math.round(a.y) : 0,
      size: isNum(a.size) ? Math.max(1, Math.round(a.size)) : 1,
      hp: isNum(a.hp) ? a.hp : maxHp, maxHp,
      speed: isNum(a.speed) ? a.speed : 30,
      moved: 0, cond: typeof a.cond === 'string' ? a.cond : '',
      hidden: a.hidden === true || undefined,
      color: COLORS[kind],
      ...(typeof a.stat === 'string' && a.stat ? { stat: a.stat } : {}),
      ...(isNum(a.initBonus) ? { initBonus: a.initBonus } : {}),
    })
  }
  if (Array.isArray(c.remove)) game.battle.tokens = game.battle.tokens.filter((t) => !c.remove!.includes(t.id))
  if (isNum(c.round) && c.round >= 1 && c.round !== game.battle.round) {
    game.battle.round = Math.round(c.round)
    for (const t of game.battle.tokens) t.moved = 0
  }
  if (typeof c.map === 'string' && c.map && c.map !== game.battle.map) {
    setMap(game, c.map)
    if (typeof c.area !== 'string') delete game.area
    ensurePartyTokens(game)
  }
  for (const it of c.gain ?? []) {
    if (!it?.name) continue
    const qty = isNum(it.qty) ? Math.round(it.qty) : 1
    changeItems(game, it.name, qty, it.note ?? it.srd)
    addLog(game, `Получава: ${it.name}${qty !== 1 ? ' ×' + qty : ''}`)
  }
  for (const it of c.lose ?? []) {
    if (!it?.name) continue
    const qty = isNum(it.qty) ? Math.round(it.qty) : 1
    if (changeItems(game, it.name, -qty)) addLog(game, `Губи: ${it.name}${qty !== 1 ? ' ×' + qty : ''}`)
  }
  if (c.money && typeof c.money === 'object' && COINS.some((k) => isNum(c.money![k]) && c.money![k])) {
    changeMoney(game, c.money)
    addLog(game, `Пари: ${moneyText(game.hero.money)}`)
  }
  const initGiven = Object.keys(c.init ?? {}).length > 0
  for (const [id, v] of Object.entries(c.init ?? {})) {
    const t = game.battle.tokens.find((k) => k.id === id)
    if (t && isNum(v)) t.init = Math.round(v)
  }
  // When the DM starts or joins a fight, companions without initiative roll their own.
  if (initGiven) {
    ensurePartyTokens(game)
    const rolled: string[] = []
    for (const m of game.party) {
      const t = game.battle.tokens.find((k) => k.id === m.id)
      if (!t || typeof t.init === 'number' || m.hp <= 0) continue
      const r = d20()
      t.init = r + (t.initBonus ?? 0)
      rolled.push(`${t.name} ${r}${t.initBonus ? (t.initBonus > 0 ? '+' : '') + t.initBonus : ''} = ${t.init}`)
    }
    if (rolled.length) addLog(game, 'Инициатива на спътниците: ' + rolled.join(', '))
  }
  if (typeof c.turn === 'string' && game.battle.tokens.some((k) => k.id === c.turn) && c.turn !== game.battle.turn) {
    game.battle.turn = c.turn
    const t = game.battle.tokens.find((k) => k.id === c.turn)!
    t.moved = 0
  }
  for (const line of c.log ?? []) if (typeof line === 'string' && line.trim()) addLog(game, line.trim())
}

/** Appends a dated entry to the journal note text. */
export function appendJournal(existing: string, entry: string, when = new Date()): string {
  const head = existing.trim() ? existing.replace(/\s*$/, '\n\n') : '---\nпринадлежи:\n  - DM\n---\n# Хроника на соло играта\n\n'
  const stamp = when.toLocaleString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `${head}### ${stamp}\n${entry.trim()}\n`
}

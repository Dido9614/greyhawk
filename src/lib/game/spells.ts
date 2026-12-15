/** Casting the hero's spells: slots, free uses, concentration. Shared by the sheet and the combat bar. */
import type { Vault } from '../vault/vault'
import { addLog, type GameState, type Hero, type Resource, type Spell } from './state'
import { spellInfo } from './srd'

export interface Slot {
  r: Resource
  i: number
  level: number
}

/** Spell slot resources by level: "Клетки 1-во ниво", "Клетки на пакта (2-ро ниво)". */
export function spellSlots(h: Hero): Slot[] {
  return h.resources
    .map((r, i) => ({ r, i, level: Number(/^Клетки(?: на пакта)?\D*(\d)/.exec(r.name)?.[1] ?? 0) }))
    .filter((x) => x.level > 0)
    .sort((a, b) => a.level - b.level)
}

/** "Unseen Servant (безплатно)" on the table is the same resource as "Unseen Servant" on the sheet. */
const base = (x: string) => x.replace(/\s*\(.*?\)\s*$/, '').trim().toLowerCase()
export const freeUse = (h: Hero, sp: Spell) => (sp.free ? h.resources.find((r) => base(r.name) === base(sp.free!) && r.cur > 0) : undefined)

export const spellLevelText = (n: number) => (n ? `${n}-во` : 'заговор')

export function canCast(h: Hero, sp: Spell): boolean {
  if (sp.level === 0) return true
  if (freeUse(h, sp)) return true
  return spellSlots(h).some((x) => x.level >= sp.level && x.r.cur > 0)
}

/** Spends what the spell needs and returns the line for the move (or null when nothing is left to cast it with). */
export function castSpell(g: GameState, vault: Vault, sp: Spell, slotLevel?: number): { text: string; note?: string } | null {
  const h = g.hero
  let how = ''
  if (sp.level > 0) {
    const free = freeUse(h, sp)
    if (free) {
      free.cur -= 1
      how = ' (безплатното използване)'
    } else {
      const slots = spellSlots(h)
      const slot = slots.find((x) => x.level === slotLevel && x.level >= sp.level && x.r.cur > 0) ?? slots.find((x) => x.level >= sp.level && x.r.cur > 0)
      if (!slot) return null
      h.resources[slot.i].cur -= 1
      how = ` (клетка ${spellLevelText(slot.level)} ниво)`
    }
  }
  const info = sp.note ? spellInfo(vault, sp.note, h.level ?? 1) : null
  if (sp.conc || info?.conc) {
    if (h.concentration) addLog(g, `${h.name}: край на концентрацията върху ${h.concentration}`)
    h.concentration = sp.name
  }
  addLog(g, `${h.name} прави ${sp.name}${how}`)
  return { text: `Правя ${sp.name}${how}.${info?.save && h.spellDc ? ` Спасяване ${info.save} срещу DC ${h.spellDc}.` : ''}`, ...(sp.note ? { note: sp.note } : {}) }
}

/** Combat features worth a button: limited uses that are not spell slots and not free spells. */
export function combatFeatures(h: Hero): Resource[] {
  const spells = new Set((h.spells ?? []).map((s) => base(s.free ?? '')).filter(Boolean))
  return h.resources.filter((r) => !/^Клетки/.test(r.name) && !spells.has(base(r.name)) && r.max > 0)
}

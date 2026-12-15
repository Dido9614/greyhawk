/** The last rolls of this session of play, newest first. */
import type { RollResult } from './game/dice'

export interface RollEntry {
  label: string
  total: number
  text: string
  crit: boolean
  fumble: boolean
  at: string
  /** Sides of the main die (20 for d20 rolls), for the animation. */
  sides: number
  /** The kept face of the main die (natural roll), when there is one d20. */
  nat?: number
}
class Rolls {
  list = $state<RollEntry[]>([])
  /** Increases with every roll, so the dice can animate. */
  tick = $state(0)
  constructor() {
    try {
      this.list = JSON.parse(sessionStorage.getItem('gh-rolls') ?? '[]')
    } catch {
      /* none */
    }
  }
  add(label: string, r: RollResult) {
    const main = r.groups?.[0]
    this.list = [{ label, total: r.total, text: r.text, crit: !!r.crit, fumble: !!r.fumble, sides: main?.sides ?? 20, ...(main?.sides === 20 && main.kept.length === 1 ? { nat: main.kept[0] } : {}), at: new Date().toLocaleTimeString('bg-BG', { hour: '2-digit', minute: '2-digit' }) }, ...this.list].slice(0, 20)
    this.tick++
    try {
      sessionStorage.setItem('gh-rolls', JSON.stringify(this.list))
    } catch {
      /* private mode */
    }
  }
}
export const rolls = new Rolls()

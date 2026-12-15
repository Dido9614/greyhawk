/** The last rolls of this session of play, newest first. */
import type { RollResult } from './game/dice'

export interface RollEntry {
  label: string
  total: number
  text: string
  crit: boolean
  fumble: boolean
  at: string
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
    this.list = [{ label, total: r.total, text: r.text, crit: !!r.crit, fumble: !!r.fumble, at: new Date().toLocaleTimeString('bg-BG', { hour: '2-digit', minute: '2-digit' }) }, ...this.list].slice(0, 20)
    this.tick++
    try {
      sessionStorage.setItem('gh-rolls', JSON.stringify(this.list))
    } catch {
      /* private mode */
    }
  }
}
export const rolls = new Rolls()

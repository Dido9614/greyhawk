/** Short notices in the corner for things that matter: XP, a level, a clue, a bond, reputation. */
export interface Toast {
  id: number
  text: string
  kind: 'xp' | 'level' | 'clue' | 'bond' | 'rep' | 'item' | 'info'
}
let next = 1
class Toasts {
  list = $state<Toast[]>([])
  push(text: string, kind: Toast['kind'] = 'info', ms = 6000) {
    const t = { id: next++, text, kind }
    this.list = [...this.list.slice(-4), t]
    setTimeout(() => this.drop(t.id), ms)
  }
  drop(id: number) {
    this.list = this.list.filter((t) => t.id !== id)
  }
}
export const toasts = new Toasts()

/** Which change lines from the DM deserve a notice, and of what kind. */
export function toastKind(line: string): Toast['kind'] | null {
  if (/^XP \+|XP:/.test(line)) return 'xp'
  if (/^Улика:/.test(line)) return 'clue'
  if (/отношение .*→/.test(line)) return 'bond'
  if (/репутация .*→/.test(line)) return 'rep'
  if (/^Получаваш:|се присъединява|напуска групата/.test(line)) return 'item'
  return null
}

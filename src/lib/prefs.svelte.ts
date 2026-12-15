/** Reading and table preferences, kept in this browser. */
export type Theme = 'book' | 'dark' | 'parchment'
export type MapMode = 'auto' | 'always' | 'never'

const KEY = 'gh-prefs'
interface Saved {
  size: number
  width: number
  theme: Theme
  mapMode: MapMode
  enterSends: boolean
  dice: boolean
}
const DEFAULTS: Saved = { size: 18, width: 780, theme: 'book', mapMode: 'auto', enterSends: true, dice: true }

function load(): Saved {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { ...DEFAULTS }
  }
}

class Prefs {
  /** Font size of the story, px. */
  size = $state(DEFAULTS.size)
  /** Width of the story column, px. */
  width = $state(DEFAULTS.width)
  theme = $state<Theme>(DEFAULTS.theme)
  /** When the battle map shows in the game. */
  mapMode = $state<MapMode>(DEFAULTS.mapMode)
  /** Enter sends the move (Shift+Enter is a new line); otherwise Ctrl+Enter sends. */
  enterSends = $state(DEFAULTS.enterSends)
  /** Rolling dice animation. */
  dice = $state(DEFAULTS.dice)

  constructor() {
    if (typeof localStorage === 'undefined') return
    const s = load()
    this.size = s.size
    this.width = s.width
    this.theme = s.theme
    this.mapMode = s.mapMode
    this.enterSends = s.enterSends
    this.dice = s.dice
  }
  save() {
    const s: Saved = { size: this.size, width: this.width, theme: this.theme, mapMode: this.mapMode, enterSends: this.enterSends, dice: this.dice }
    try {
      localStorage.setItem(KEY, JSON.stringify(s))
    } catch {
      /* private mode */
    }
  }
  /** Puts the preferences on the page (theme and reading variables). */
  apply() {
    const r = document.documentElement
    r.dataset.theme = this.theme
    r.style.setProperty('--read-size', `${this.size}px`)
    r.style.setProperty('--read-width', `${this.width}px`)
    r.style.colorScheme = this.theme === 'dark' ? 'dark' : 'light'
  }
}

export const prefs = new Prefs()

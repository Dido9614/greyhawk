import type { VaultSource } from '../vault/source'
import { emptyGame, parseGame, SAVE_PATH, serializeGame, type GameState } from './state'

export type SyncStatus = 'loading' | 'saved' | 'saving' | 'error' | 'new'

/**
 * Keeps the game state in sync with the save file in the vault.
 * Local edits are written after a short pause; edits made to the file from outside
 * (by Claude, or by hand in Obsidian) are picked up by polling its modification time.
 */
export class GameStore {
  game = $state<GameState>(emptyGame())
  status = $state<SyncStatus>('loading')
  message = $state('')

  private lastSeen = 0 // file mtime after our last read or write
  private timer: ReturnType<typeof setTimeout> | null = null
  private poller: ReturnType<typeof setInterval> | null = null
  private writing: Promise<void> | null = null

  constructor(
    private source: VaultSource,
    public path = SAVE_PATH,
    private delay = 500,
  ) {}

  async load(): Promise<void> {
    const st = await this.source.stat(this.path)
    if (!st) {
      this.game = emptyGame()
      this.status = 'new'
      return
    }
    try {
      this.game = parseGame(await this.source.readText(this.path))
      this.lastSeen = st.modified
      this.status = 'saved'
      this.message = ''
    } catch (e) {
      this.status = 'error'
      this.message = 'Файлът с играта не се чете: ' + ((e as Error)?.message ?? e)
    }
  }

  /** Call after every change to `game`. */
  changed() {
    if (this.status === 'error') return
    this.status = 'saving'
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.delay)
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.writing) await this.writing
    this.writing = (async () => {
      try {
        const st = await this.source.stat(this.path)
        if (st && this.lastSeen && st.modified > this.lastSeen) {
          // Someone else changed the file since we read it: theirs wins, ours is dropped.
          await this.load()
          this.message = 'Файлът беше променен отвън. Заредих новата версия, последната ти промяна не е записана.'
          return
        }
        await this.source.writeText(this.path, serializeGame($state.snapshot(this.game) as GameState))
        this.lastSeen = (await this.source.stat(this.path))?.modified ?? Date.now()
        this.status = 'saved'
      } catch (e) {
        this.status = 'error'
        this.message = 'Не се записа: ' + ((e as Error)?.message ?? e)
      } finally {
        this.writing = null
      }
    })()
    await this.writing
  }

  /** Reloads if the file changed outside the site. Returns true when it reloaded. */
  async checkExternal(): Promise<boolean> {
    if (this.timer || this.writing) return false
    const st = await this.source.stat(this.path)
    if (!st || st.modified <= this.lastSeen) return false
    await this.load()
    this.message = 'Играта е обновена отвън.'
    return true
  }

  start(interval = 3000) {
    this.stop()
    this.poller = setInterval(() => void this.checkExternal(), interval)
  }

  stop() {
    if (this.poller) clearInterval(this.poller)
    this.poller = null
  }

  /** Creates the save file from a starting state. */
  async create(initial: GameState) {
    this.game = initial
    this.status = 'saving'
    this.lastSeen = 0
    await this.flush()
  }
}

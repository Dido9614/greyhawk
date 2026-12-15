import { del, get, set } from 'idb-keyval'
import { setMap } from './game/state'
import { GameStore } from './game/store.svelte'
import { FsaSource, MemorySource, type VaultSource } from './vault/source'
import { Vault, type LoadProgress } from './vault/vault'

const HANDLE_KEY = 'vault-handle'

export type Route =
  | { name: 'home' }
  | { name: 'note'; path: string; heading?: string }
  | { name: 'maps' }
  | { name: 'table' }
  | { name: 'turn' }
  | { name: 'book' }
  | { name: 'settings' }
  | { name: 'search'; q: string }

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, '')
  if (h.startsWith('n/')) {
    const [p, head] = h.slice(2).split('::')
    return { name: 'note', path: decodeURIComponent(p), heading: head ? decodeURIComponent(head) : undefined }
  }
  if (h === 'maps') return { name: 'maps' }
  if (h === 'table') return { name: 'table' }
  if (h === 'turn') return { name: 'turn' }
  if (h === 'book') return { name: 'book' }
  if (h === 'settings') return { name: 'settings' }
  if (h.startsWith('search/')) return { name: 'search', q: decodeURIComponent(h.slice(7)) }
  return { name: 'home' }
}

export const supportsFsa = typeof window !== 'undefined' && 'showDirectoryPicker' in window

class AppState {
  vault = $state<Vault | null>(null)
  progress = $state<LoadProgress | null>(null)
  error = $state('')
  route = $state<Route>(parseHash(typeof location !== 'undefined' ? location.hash : ''))
  /** The navigation menu: hidden on phones and while the game shows a big map; open as an overlay. */
  menuOpen = $state(false)
  /** The game page asks for the whole width (big battle map). */
  focus = $state(false)
  savedName = $state<string | null>(null)
  game = $state<GameStore | null>(null)

  constructor() {
    if (typeof window === 'undefined') return
    window.addEventListener('hashchange', () => (this.route = parseHash(location.hash)))
    get<FileSystemDirectoryHandle>(HANDLE_KEY)
      .then((h) => (this.savedName = h?.name ?? null))
      .catch(() => {})
  }

  async pick() {
    this.error = ''
    try {
      // @ts-expect-error showDirectoryPicker is Chromium-only
      const handle: FileSystemDirectoryHandle = await window.showDirectoryPicker({ id: 'greyhawk-vault', mode: 'readwrite' })
      await set(HANDLE_KEY, handle).catch(() => {})
      await this.open(handle)
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') this.error = 'Трезорът не се отвори: ' + ((e as Error)?.message ?? e)
    }
  }

  async reopen() {
    this.error = ''
    const handle = await get<FileSystemDirectoryHandle>(HANDLE_KEY).catch(() => undefined)
    if (!handle) return this.pick()
    try {
      // @ts-expect-error permission API is Chromium-only
      const perm = await handle.requestPermission({ mode: 'readwrite' })
      if (perm !== 'granted') {
        this.error = 'Браузърът няма разрешение за папката. Опитай пак или избери трезора наново.'
        return
      }
      await this.open(handle)
    } catch (e) {
      this.error = 'Трезорът не се отвори: ' + ((e as Error)?.message ?? e)
    }
  }

  async forget() {
    await del(HANDLE_KEY).catch(() => {})
    this.savedName = null
  }

  private async open(handle: FileSystemDirectoryHandle) {
    this.progress = { done: 0, total: 0 }
    try {
      this.vault?.dispose()
      this.vault = await Vault.load(new FsaSource(handle), (p) => (this.progress = p))
      this.savedName = handle.name
      await this.startGame(this.vault.source)
    } finally {
      this.progress = null
    }
  }

  /** Development helper: loads a vault from a static folder with a manifest.json file list. */
  async openDemo(base: string) {
    const list: string[] = await (await fetch(base + 'manifest.json')).json()
    const files = new Map<string, string | Blob>()
    await Promise.all(
      list.map(async (p) => {
        const r = await fetch(base + p.split('/').map(encodeURIComponent).join('/'))
        files.set(p, /\.md$/i.test(p) ? await r.text() : await r.blob())
      }),
    )
    this.vault = await Vault.load(new MemorySource('Legends of Greyhawk', files), (p) => (this.progress = p))
    this.progress = null
    await this.startGame(this.vault.source)
  }

  private async startGame(source: VaultSource) {
    this.game?.stop()
    const g = new GameStore(source)
    await g.load()
    g.start()
    this.game = g
  }

  /** Puts an image from the vault on the battle map and opens the table. */
  useMap(path: string | null) {
    if (!this.game || this.game.status === 'loading' || this.game.status === 'error') return
    setMap(this.game.game, path)
    if (this.game.status !== 'new') this.game.changed()
    go('/table')
  }

  async refresh() {
    if (!this.vault) return
    const source = this.vault.source
    this.progress = { done: 0, total: 0 }
    try {
      this.vault.dispose()
      this.vault = await Vault.load(source, (p) => (this.progress = p))
    } finally {
      this.progress = null
    }
  }
}

export const app = new AppState()

export function go(hash: string) {
  location.hash = hash
}

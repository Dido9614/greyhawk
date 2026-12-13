import { del, get, set } from 'idb-keyval'
import { FsaSource, MemorySource } from './vault/source'
import { Vault, type LoadProgress } from './vault/vault'

const HANDLE_KEY = 'vault-handle'

export type Route =
  | { name: 'home' }
  | { name: 'note'; path: string; heading?: string }
  | { name: 'maps' }
  | { name: 'search'; q: string }

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, '')
  if (h.startsWith('n/')) {
    const [p, head] = h.slice(2).split('::')
    return { name: 'note', path: decodeURIComponent(p), heading: head ? decodeURIComponent(head) : undefined }
  }
  if (h === 'maps') return { name: 'maps' }
  if (h.startsWith('search/')) return { name: 'search', q: decodeURIComponent(h.slice(7)) }
  return { name: 'home' }
}

export const supportsFsa = typeof window !== 'undefined' && 'showDirectoryPicker' in window

class AppState {
  vault = $state<Vault | null>(null)
  progress = $state<LoadProgress | null>(null)
  error = $state('')
  route = $state<Route>(parseHash(typeof location !== 'undefined' ? location.hash : ''))
  savedName = $state<string | null>(null)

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

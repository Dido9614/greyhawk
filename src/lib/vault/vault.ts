import MiniSearch from 'minisearch'
import { parseNote, type ParsedNote } from './parse'
import type { VaultFile, VaultSource } from './source'

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i

export interface Backlink {
  from: string // note path
}

export interface LoadProgress {
  done: number
  total: number
}

const norm = (s: string) => s.normalize('NFC').toLowerCase()
const stripMd = (s: string) => s.replace(/\.md$/i, '')

/** The whole vault, parsed and indexed in memory. */
export class Vault {
  notes = new Map<string, ParsedNote>()
  files: VaultFile[] = []
  private byName = new Map<string, string[]>() // lower-case basename (no .md for notes) -> paths
  private backlinks = new Map<string, Set<string>>()
  private search!: MiniSearch
  private blobUrls = new Map<string, string>()

  constructor(public source: VaultSource) {}

  static async load(source: VaultSource, onProgress?: (p: LoadProgress) => void): Promise<Vault> {
    const v = new Vault(source)
    v.files = (await source.list()).sort((a, b) => a.path.localeCompare(b.path, 'bg'))
    const md = v.files.filter((f) => /\.md$/i.test(f.path))
    let done = 0
    const batch = 24
    for (let i = 0; i < md.length; i += batch) {
      await Promise.all(
        md.slice(i, i + batch).map(async (f) => {
          try {
            v.notes.set(f.path, parseNote(f.path, await source.readText(f.path)))
          } catch (e) {
            console.warn('Не се прочете', f.path, e)
          }
          done++
        }),
      )
      onProgress?.({ done, total: md.length })
    }
    v.reindex()
    return v
  }

  /** Rebuilds name lookup, backlinks and search after notes change. */
  reindex() {
    this.byName.clear()
    for (const f of this.files) {
      const base = f.path.slice(f.path.lastIndexOf('/') + 1)
      const keys = /\.md$/i.test(base) ? [stripMd(base)] : [base]
      const note = this.notes.get(f.path)
      if (note) keys.push(...note.aliases)
      for (const k of keys) {
        const key = norm(k)
        const list = this.byName.get(key) ?? []
        list.push(f.path)
        this.byName.set(key, list)
      }
    }

    this.backlinks.clear()
    for (const n of this.notes.values()) {
      for (const l of n.links) {
        const to = this.resolve(l.target, n.path)
        if (!to || to === n.path) continue
        const set = this.backlinks.get(to) ?? new Set()
        set.add(n.path)
        this.backlinks.set(to, set)
      }
    }

    this.search = new MiniSearch({
      fields: ['title', 'aliases', 'tags', 'text'],
      storeFields: ['title', 'folder'],
      idField: 'path',
      searchOptions: { boost: { title: 4, aliases: 3, tags: 2 }, prefix: true, fuzzy: 0.15 },
      processTerm: (t) => norm(t),
    })
    this.search.addAll(
      [...this.notes.values()].map((n) => ({
        path: n.path,
        title: n.title,
        folder: n.folder,
        aliases: n.aliases.join(' '),
        tags: n.tags.join(' '),
        text: n.body.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`|\[\]!-]+/g, ' '),
      })),
    )
  }

  /**
   * Resolves a wiki-link target the way Obsidian does: a path-like target matches by
   * path suffix; a bare name matches by file name (or alias), preferring the linking
   * note's folder, then the shortest path.
   */
  resolve(target: string, fromPath?: string): string | undefined {
    if (!target) return fromPath
    const t = target.replace(/\\/g, '/').replace(/^\/+/, '')
    const tn = norm(t)
    if (t.includes('/')) {
      const withMd = /\.[a-z0-9]{2,5}$/i.test(t) ? [tn] : [tn + '.md', tn]
      for (const f of this.files) {
        const p = norm(f.path)
        if (withMd.some((w) => p === w || p.endsWith('/' + w))) return f.path
      }
      return undefined
    }
    const candidates = this.byName.get(tn) ?? this.byName.get(norm(stripMd(t)))
    if (!candidates?.length) return undefined
    if (candidates.length === 1) return candidates[0]
    const fromFolder = fromPath ? fromPath.slice(0, fromPath.lastIndexOf('/')) : ''
    const same = candidates.find((c) => c.slice(0, c.lastIndexOf('/')) === fromFolder)
    if (same) return same
    return [...candidates].sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0]
  }

  backlinksOf(path: string): string[] {
    return [...(this.backlinks.get(path) ?? [])].sort((a, b) =>
      (this.notes.get(a)?.title ?? a).localeCompare(this.notes.get(b)?.title ?? b, 'bg'),
    )
  }

  find(query: string, limit = 30) {
    if (!query.trim()) return []
    return this.search.search(query).slice(0, limit) as unknown as { id: string; title: string; folder: string; score: number }[]
  }

  images(): VaultFile[] {
    return this.files.filter((f) => IMAGE_EXT.test(f.path))
  }

  /** Top-level folders, in vault order, with their notes. */
  sections(): { folder: string; label: string }[] {
    const seen = new Set<string>()
    for (const n of this.notes.values()) {
      const top = n.folder.split('/')[0]
      if (top) seen.add(top)
    }
    return [...seen]
      .sort((a, b) => a.localeCompare(b, 'bg', { numeric: true }))
      .map((folder) => ({ folder, label: folder.replace(/^\d+\.\s*/, '') }))
  }

  async blobUrl(path: string): Promise<string> {
    const hit = this.blobUrls.get(path)
    if (hit) return hit
    const url = URL.createObjectURL(await this.source.readBlob(path))
    this.blobUrls.set(path, url)
    return url
  }

  async save(path: string, text: string) {
    await this.source.writeText(path, text)
    this.notes.set(path, parseNote(path, text))
    if (!this.files.some((f) => f.path === path)) this.files.push({ path, size: text.length, modified: Date.now() })
    this.reindex()
  }

  dispose() {
    for (const u of this.blobUrls.values()) URL.revokeObjectURL(u)
    this.blobUrls.clear()
  }
}

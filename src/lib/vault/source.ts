/** A read/write view of an Obsidian vault. Paths are vault-relative and use "/". */
export interface VaultFile {
  path: string
  size: number
  modified: number
}

export interface VaultSource {
  readonly name: string
  list(): Promise<VaultFile[]>
  readText(path: string): Promise<string>
  readBlob(path: string): Promise<Blob>
  writeText(path: string, text: string): Promise<void>
  /** Size and modification time, or null when the file does not exist. */
  stat(path: string): Promise<{ size: number; modified: number } | null>
}

/** Folders that are never indexed. */
export const IGNORED_DIRS = new Set(['.obsidian', '.trash', '.git', '.export', 'node_modules'])

export function isIgnored(path: string): boolean {
  return path.split('/').some((seg) => IGNORED_DIRS.has(seg))
}

/** Vault backed by the browser File System Access API (Chrome / Edge). */
export class FsaSource implements VaultSource {
  constructor(private root: FileSystemDirectoryHandle) {}

  get name() {
    return this.root.name
  }

  async list(): Promise<VaultFile[]> {
    const out: VaultFile[] = []
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
      const tasks: Promise<void>[] = []
      for await (const [name, handle] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
        const path = prefix ? `${prefix}/${name}` : name
        if (handle.kind === 'directory') {
          if (!IGNORED_DIRS.has(name)) tasks.push(walk(handle as FileSystemDirectoryHandle, path))
        } else {
          tasks.push(
            (handle as FileSystemFileHandle).getFile().then((f) => {
              out.push({ path, size: f.size, modified: f.lastModified })
            }),
          )
        }
      }
      await Promise.all(tasks)
    }
    await walk(this.root, '')
    return out
  }

  private async fileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
    const parts = path.split('/')
    let dir = this.root
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create })
    return dir.getFileHandle(parts[parts.length - 1], { create })
  }

  async readText(path: string) {
    return (await (await this.fileHandle(path)).getFile()).text()
  }

  async readBlob(path: string) {
    return (await this.fileHandle(path)).getFile()
  }

  async stat(path: string) {
    try {
      const f = await (await this.fileHandle(path)).getFile()
      return { size: f.size, modified: f.lastModified }
    } catch {
      return null
    }
  }

  async writeText(path: string, text: string) {
    const h = await this.fileHandle(path, true)
    const w = await h.createWritable()
    await w.write(text)
    await w.close()
  }
}

/** In-memory vault, used by tests and the demo. */
export class MemorySource implements VaultSource {
  private times = new Map<string, number>()

  constructor(
    public name: string,
    private files: Map<string, string | Blob>,
  ) {}

  async stat(path: string) {
    const f = this.files.get(path)
    if (f === undefined) return null
    return { size: typeof f === 'string' ? f.length : f.size, modified: this.times.get(path) ?? 0 }
  }

  /** Test helper: simulates someone else editing the file. */
  touch(path: string, text: string, modified = Date.now()) {
    this.files.set(path, text)
    this.times.set(path, modified)
  }

  async list() {
    return [...this.files.keys()]
      .filter((p) => !isIgnored(p))
      .map((path) => ({ path, size: 0, modified: 0 }))
  }

  async readText(path: string) {
    const f = this.files.get(path)
    if (f === undefined) throw new Error(`Няма такъв файл: ${path}`)
    return typeof f === 'string' ? f : f.text()
  }

  async readBlob(path: string) {
    const f = this.files.get(path)
    if (f === undefined) throw new Error(`Няма такъв файл: ${path}`)
    return typeof f === 'string' ? new Blob([f]) : f
  }

  async writeText(path: string, text: string) {
    this.files.set(path, text)
    this.times.set(path, Math.max(Date.now(), (this.times.get(path) ?? 0) + 1))
  }
}

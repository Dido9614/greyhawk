import type { ParsedNote } from './vault/parse'

export interface Folder {
  name: string
  path: string
  folders: Folder[]
  notes: { path: string; title: string }[]
  count: number
}

const cmp = (a: string, b: string) => a.localeCompare(b, 'bg', { numeric: true, sensitivity: 'base' })

/** Folder tree of notes; hidden system folders (starting with "_" or ".") are left out. */
export function buildTree(notes: Iterable<ParsedNote>): Folder {
  const root: Folder = { name: '', path: '', folders: [], notes: [], count: 0 }
  for (const n of notes) {
    if (n.folder.split('/').some((s) => s.startsWith('_') || s.startsWith('.'))) continue
    let cur = root
    if (n.folder) {
      let acc = ''
      for (const seg of n.folder.split('/')) {
        acc = acc ? `${acc}/${seg}` : seg
        let next = cur.folders.find((f) => f.name === seg)
        if (!next) {
          next = { name: seg, path: acc, folders: [], notes: [], count: 0 }
          cur.folders.push(next)
        }
        cur = next
      }
    }
    cur.notes.push({ path: n.path, title: n.name })
  }
  const finish = (f: Folder): number => {
    f.folders.sort((a, b) => cmp(a.name, b.name))
    f.notes.sort((a, b) => cmp(a.title, b.title))
    f.count = f.notes.length + f.folders.reduce((s, c) => s + finish(c), 0)
    return f.count
  }
  finish(root)
  return root
}

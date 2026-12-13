import { parse as parseYaml } from 'yaml'

export interface WikiLink {
  target: string // note or file name as written, without heading
  heading?: string // text after '#', if any ('^block' kept as written)
  alias?: string
  embed: boolean
}

export interface ParsedNote {
  path: string
  name: string // file name without extension
  folder: string // vault-relative folder ('' for root)
  title: string
  frontmatter: Record<string, unknown>
  body: string
  links: WikiLink[]
  tags: string[]
  aliases: string[]
}

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** [[target#heading|alias]] and ![[...]]; a "\|" inside tables counts as the alias pipe. */
export const WIKILINK_RE = /(!?)\[\[([^\[\]]+?)\]\]/g

export function splitLink(inner: string, embed: boolean): WikiLink {
  const normalized = inner.replace(/\\\|/g, '|')
  const pipe = normalized.indexOf('|')
  const ref = pipe >= 0 ? normalized.slice(0, pipe) : normalized
  const alias = pipe >= 0 ? normalized.slice(pipe + 1).trim() : undefined
  const hash = ref.indexOf('#')
  const target = (hash >= 0 ? ref.slice(0, hash) : ref).trim()
  const heading = hash >= 0 ? ref.slice(hash + 1).trim() : undefined
  return { target, heading: heading || undefined, alias: alias || undefined, embed }
}

export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const m = FM_RE.exec(text)
  if (!m) return { data: {}, body: text }
  let data: Record<string, unknown> = {}
  try {
    const parsed = parseYaml(m[1])
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed as Record<string, unknown>
  } catch {
    // Broken frontmatter: keep the note readable, ignore the metadata.
  }
  return { data, body: text.slice(m[0].length) }
}

function asStringList(v: unknown): string[] {
  if (v == null) return []
  if (Array.isArray(v)) return v.filter((x) => x != null).map((x) => String(x).trim()).filter(Boolean)
  return String(v)
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Strips fenced code so links and tags inside code blocks are not counted. */
function withoutCode(body: string): string {
  return body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '').replace(/`[^`\n]*`/g, '')
}

const TAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_\-/]*\p{L}[\p{L}\p{N}_\-/]*)/gu

export function parseNote(path: string, text: string): ParsedNote {
  const { data, body } = splitFrontmatter(text.replace(/^﻿/, ''))
  const slash = path.lastIndexOf('/')
  const folder = slash >= 0 ? path.slice(0, slash) : ''
  const name = path.slice(slash + 1).replace(/\.md$/i, '')

  const plain = withoutCode(body)
  const links: WikiLink[] = []
  for (const m of plain.matchAll(WIKILINK_RE)) links.push(splitLink(m[2], m[1] === '!'))

  const tags = new Set(asStringList(data.tags).map((t) => t.replace(/^#/, '')))
  for (const m of plain.matchAll(TAG_RE)) tags.add(m[1])

  const h1 = /^#\s+(.+?)\s*#*\s*$/m.exec(plain)
  const fmTitle = typeof data.title === 'string' ? data.title : undefined
  const title = (fmTitle || (h1 ? h1[1].replace(/\*\*|__/g, '').trim() : '') || name).trim()

  return {
    path,
    name,
    folder,
    title,
    frontmatter: data,
    body,
    links,
    tags: [...tags],
    aliases: asStringList(data.aliases),
  }
}

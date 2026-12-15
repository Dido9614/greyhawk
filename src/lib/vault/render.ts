import MarkdownIt, { type Env, type StateCore, type StateInline, type Token } from 'markdown-it'
import { splitLink, type WikiLink } from './parse'
import { IMAGE_EXT } from './vault'

interface Callout {
  type: string
  title: string
  fold: '' | '+' | '-'
}
const calloutOf = (t: Token) => (t.meta as { callout?: Callout } | null)?.callout

export interface RenderEnv extends Env {
  /** Resolves a link target (from the note being rendered) to a vault path. */
  resolve: (target: string) => string | undefined
  /** Display title for a note path. */
  titleOf: (path: string) => string
}

export const noteHref = (path: string, heading?: string) =>
  '#/n/' + encodeURIComponent(path) + (heading ? '::' + encodeURIComponent(heading) : '')

export function slugify(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** `[!note]`, `[!note]- Title`, and Obsidian's `[!infobox|left clean wmed static]` (metadata after |). */
const CALLOUT_RE = /^\[!([\w-]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*(.*)$/

const CALLOUT_LABEL: Record<string, string> = {
  info: 'Информация', note: 'Бележка', tip: 'Съвет', hint: 'Съвет', important: 'Важно',
  warning: 'Внимание', caution: 'Внимание', danger: 'Опасност', error: 'Грешка', bug: 'Бъг',
  example: 'Пример', quote: 'Цитат', abstract: 'Обобщение', summary: 'Обобщение', todo: 'Задача',
  question: 'Въпрос', faq: 'Въпрос', success: 'Готово', failure: 'Неуспех', infobox: 'Справка',
}

function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const src = state.src
  let pos = state.pos
  const embed = src.charCodeAt(pos) === 0x21 /* ! */
  if (embed) pos++
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false
  const end = src.indexOf(']]', pos + 2)
  if (end < 0) return false
  const inner = src.slice(pos + 2, end)
  if (!inner || inner.includes('[[') || inner.includes('\n')) return false
  if (!silent) {
    const tok = state.push('wikilink', '', 0)
    tok.meta = splitLink(inner, embed) as unknown as Record<string, unknown>
  }
  state.pos = end + 2
  return true
}

function calloutRule(state: StateCore) {
  const toks = state.tokens
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type !== 'blockquote_open') continue
    const inline = toks[i + 2]
    if (toks[i + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') continue
    const lines = inline.content.split('\n')
    const m = CALLOUT_RE.exec(lines[0].trim())
    if (!m) continue
    const type = m[1].toLowerCase()
    // An infobox (statblocks, NPC cards) has no title line of its own.
    const title = m[3].trim() || (type === 'infobox' ? '' : CALLOUT_LABEL[type] || m[1])
    const callout: Callout = { type, title, fold: m[2] as Callout['fold'] }
    toks[i].meta = { callout }
    // find the matching close
    let depth = 0
    for (let j = i; j < toks.length; j++) {
      if (toks[j].type === 'blockquote_open') depth++
      if (toks[j].type === 'blockquote_close' && --depth === 0) {
        toks[j].meta = { callout }
        break
      }
    }
    inline.content = lines.slice(1).join('\n')
    if (!inline.content.trim()) {
      toks[i + 1].hidden = true
      toks[i + 3].hidden = true
    }
  }
}

function headingIds(state: StateCore) {
  const used = new Map<string, number>()
  const toks = state.tokens
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type !== 'heading_open') continue
    const text = toks[i + 1].content.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    let id = slugify(text) || 'h'
    const n = used.get(id) ?? 0
    used.set(id, n + 1)
    if (n) id += '-' + n
    toks[i].attrSet('id', 'h-' + id)
  }
}

export function createRenderer() {
  const md = new MarkdownIt({ html: true, linkify: true, breaks: true, typographer: false })
  md.inline.ruler.before('link', 'wikilink', wikilinkRule)
  md.core.ruler.after('block', 'callout', calloutRule)
  md.core.ruler.push('heading_ids', headingIds)

  md.renderer.rules.wikilink = (tokens, idx, _o, e) => {
    const env = e as RenderEnv
    const l = tokens[idx].meta as unknown as WikiLink
    const path = l.target ? env.resolve(l.target) : undefined
    const label = esc(l.alias ?? (l.target ? (l.heading ? `${l.target} › ${l.heading}` : l.target) : (l.heading ?? '')))
    if (l.embed) {
      if (path && IMAGE_EXT.test(path)) {
        const width = l.alias && /^\d+(x\d+)?$/.test(l.alias) ? ` width="${l.alias.split('x')[0]}"` : ''
        return `<img class="vault-img" data-vault-src="${esc(path)}" alt="${esc(l.target)}"${width} loading="lazy">`
      }
      if (path && /\.md$/i.test(path)) {
        return `<a class="embed-card" href="${noteHref(path, l.heading)}">↳ ${esc(env.titleOf(path))}${l.heading ? ' › ' + esc(l.heading) : ''}</a>`
      }
      if (path) return `<a class="file-link" data-vault-file="${esc(path)}" href="#">${label}</a>`
      // Layout spacers of the statblock template ("Infobox Blank Space.png") are not content.
      if (/blank space/i.test(l.target)) return ''
      return `<span class="unresolved" title="Липсва в трезора">${label}</span>`
    }
    if (!l.target && l.heading) return `<a class="internal" href="#h-${slugify(l.heading)}">${label}</a>`
    if (!path) return `<span class="unresolved" title="Липсва в трезора">${label}</span>`
    if (!/\.md$/i.test(path)) return `<a class="file-link" data-vault-file="${esc(path)}" href="#">${label}</a>`
    return `<a class="internal" href="${noteHref(path, l.heading)}">${label}</a>`
  }

  const defaultFence = md.renderer.rules.fence!
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const lang = tokens[idx].info.trim().split(/\s+/)[0].toLowerCase()
    if (lang === 'dataview' || lang === 'dataviewjs')
      return '<div class="dv-placeholder">Динамичен блок от Obsidian (Dataview). Вижда се само в Obsidian.</div>'
    if (lang === 'meta-bind' || lang.startsWith('meta-bind') || lang === 'button') return ''
    return defaultFence(tokens, idx, opts, env, self)
  }

  md.renderer.rules.blockquote_open = (tokens, idx, opts, _env, self) => {
    const c = calloutOf(tokens[idx])
    if (!c) return self.renderToken(tokens, idx, opts)
    const cls = `callout callout-${esc(c.type)}`
    const title = md.renderInline(c.title, _env)
    if (c.fold) return `<details class="${cls}"${c.fold === '+' ? ' open' : ''}><summary class="callout-title">${title}</summary><div class="callout-body">`
    return title ? `<div class="${cls}"><div class="callout-title">${title}</div><div class="callout-body">` : `<div class="${cls}"><div class="callout-body">`
  }
  md.renderer.rules.blockquote_close = (tokens, idx, opts, _env, self) => {
    const c = calloutOf(tokens[idx])
    if (!c) return self.renderToken(tokens, idx, opts)
    return c.fold ? '</div></details>' : '</div></div>'
  }

  const defaultLinkOpen = md.renderer.rules.link_open ?? ((t, i, o, _e, s) => s.renderToken(t, i, o))
  md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
    const href = String(tokens[idx].attrGet('href') ?? '')
    if (/^https?:/i.test(href)) {
      tokens[idx].attrSet('target', '_blank')
      tokens[idx].attrSet('rel', 'noopener noreferrer')
    }
    return defaultLinkOpen(tokens, idx, opts, env, self)
  }

  return {
    render(body: string, env: RenderEnv): string {
      const pre = body
        .replace(/%%[\s\S]*?%%/g, '') // Obsidian comments
        .replace(/[ \t]\^[\w-]+$/gm, '') // block ids
        .replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
      return md.render(pre, env)
    },
  }
}

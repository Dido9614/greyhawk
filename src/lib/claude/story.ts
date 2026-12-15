/**
 * The running story of the solo game, kept as Markdown in the vault so it also reads well in Obsidian:
 *
 *   ## Ход 3 · 14 декември 2026 г., 00:20
 *   > **Балмонд:** Сплашвам Вериса…
 *
 *   Текстът на ДМ-а…
 */
export const STORY_PATH = '0. DM/Соло/Разказ.md'

export interface StoryTurn {
  n: number
  when: string
  actor: string
  player: string
  dm: string
  /** Scene title, when this turn moved to a new place. */
  scene?: string
  /** "Промени на масата" items, shown as small event lines. */
  events: string[]
}

const SCENE_RE = /^### Сцена: (.+)\n+/
const EVENTS_RE = /\n*\*Промени на масата:\*\s*([^\n]*)\s*$/

const HEAD_RE = /^## Ход (\d+)(?: · ([^\n]*))?$/m

export function parseStory(md: string): StoryTurn[] {
  const out: StoryTurn[] = []
  const parts = md.split(/^(?=## Ход \d+)/m)
  for (const part of parts) {
    const m = HEAD_RE.exec(part)
    if (!m || m.index !== 0) continue
    const lines = part.slice(m[0].length).replace(/^\n+/, '').split('\n')
    const quote: string[] = []
    let i = 0
    while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^>\s?/, ''))
    const q = quote.join('\n').trim()
    const am = /^\*\*([^*]+):\*\*\s*/.exec(q)
    let dm = lines.slice(i).join('\n').replace(/\n---\s*$/, '').trim()
    let scene: string | undefined
    const sm = SCENE_RE.exec(dm)
    if (sm) {
      scene = sm[1].trim()
      dm = dm.slice(sm[0].length)
    }
    const em = EVENTS_RE.exec(dm)
    const events = em ? em[1].split(' · ').map((e) => e.trim()).filter(Boolean) : []
    if (em) dm = dm.slice(0, em.index).trim()
    out.push({
      n: Number(m[1]),
      when: (m[2] ?? '').trim(),
      actor: am ? am[1].trim() : '',
      player: am ? q.slice(am[0].length).trim() : q,
      dm,
      ...(scene ? { scene } : {}),
      events,
    })
  }
  return out
}

const quoteBlock = (text: string) =>
  text
    .trim()
    .split('\n')
    .map((l) => ('> ' + l).trimEnd())
    .join('\n')

export function formatTurn(t: Omit<StoryTurn, 'when' | 'events'> & { when?: Date | string; events?: string[] }): string {
  const when = t.when instanceof Date || t.when === undefined
    ? (t.when ?? new Date()).toLocaleString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : t.when
  const scene = t.scene ? `### Сцена: ${t.scene}\n\n` : ''
  const events = t.events?.length ? `\n\n*Промени на масата:* ${t.events.join(' · ')}` : ''
  return `## Ход ${t.n} · ${when}\n${quoteBlock(`**${t.actor}:** ${t.player || '(продължава)'}`)}\n\n${scene}${t.dm.trim()}${events}\n`
}

export function appendTurn(md: string, t: { actor: string; player: string; dm: string; when?: Date; scene?: string; events?: string[] }): { text: string; n: number } {
  const turns = parseStory(md)
  const n = (turns.at(-1)?.n ?? 0) + 1
  const head = md.trim() ? md.replace(/\s*$/, '\n\n') : '---\nпринадлежи:\n  - DM\n---\n# Разказ на соло играта\n\n'
  return { text: head + formatTurn({ ...t, n }), n }
}

/** The numbered choices at the end of the DM's text ("1. …", "2) …", "**1.** …"). */
export function extractOptions(dm: string): string[] {
  const lines = dm.replace(/\*Промени на масата:\*[^\n]*/g, '').trim().split('\n')
  const opts: string[] = []
  let started = false
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    const m = /^(?:\*\*)?(\d+)[.)](?:\*\*)?\s+(.+)$/.exec(line)
    if (m) {
      opts.unshift(m[2].replace(/\*\*/g, '').trim())
      started = true
    } else if (!line && !started) continue
    else if (started && (!line || /^[-*_]{3,}$/.test(line))) break
    else if (started) {
      // A wrapped option line or a lead-in like "Какво правиш?"; stop at prose.
      if (/[?:]$/.test(line) || line.length > 0) break
    } else if (/^(или|\*или)/i.test(line) || /нещо друго/i.test(line)) continue
    else break
  }
  return opts
}

/** The last DM reply, shortened, so the next prompt keeps the thread (and what "2" means). */
export function lastReplyContext(turns: StoryTurn[], max = 900): string {
  const t = turns.at(-1)
  if (!t) return ''
  const text = t.dm.replace(/\*Промени на масата:\*[^\n]*/g, '').trim()
  const cut = text.length > max ? '…' + text.slice(-max) : text
  return `${t.actor ? t.actor + ': ' : ''}${t.player}\nДМ: ${cut}`
}

/** Removes the last turn (for undo). */
export function dropLastTurn(md: string): string {
  const i = md.search(/^## Ход \d+[^\n]*$(?![\s\S]*^## Ход \d+)/m)
  return i < 0 ? md : md.slice(0, i).replace(/\s*$/, '\n')
}

/** Replaces the DM text (and/or the player's line) of turn n, keeping everything else of the file as it was. */
export function replaceTurn(md: string, n: number, change: { dm?: string; player?: string }): string {
  const parts = md.split(/^(?=## Ход \d+)/m)
  return parts
    .map((part) => {
      const m = HEAD_RE.exec(part)
      if (!m || m.index !== 0 || Number(m[1]) !== n) return part
      const t = parseStory(part)[0]
      if (!t) return part
      const tail = /\n*$/.exec(part)?.[0] ?? '\n'
      return formatTurn({ ...t, dm: change.dm ?? t.dm, player: change.player ?? t.player }).replace(/\n*$/, '') + (tail.length > 1 ? tail : '\n\n')
    })
    .join('')
}

export interface SessionGroup {
  /** Session number, from 1. */
  n: number
  turns: StoryTurn[]
  /** Date of the first turn ("14 декември 2026"). */
  day: string
}

const dayOf = (when: string) => when.split(/[,·]/)[0].replace(/\s*г\.?\s*(в\s*)?\d{1,2}:\d{2}.*$/, '').replace(/\s+\d{1,2}:\d{2}.*$/, '').trim()

/**
 * Turns grouped by session: by the turn numbers where sessions ended, when known;
 * before the first known end (or without any), one group per day of play.
 */
export function groupSessions(turns: StoryTurn[], ends: number[] = []): SessionGroup[] {
  const out: SessionGroup[] = []
  let cur: StoryTurn[] = []
  let lastDay = ''
  const sorted = [...ends].sort((a, b) => a - b)
  const push = () => {
    if (cur.length) out.push({ n: out.length + 1, turns: cur, day: dayOf(cur[0].when) })
    cur = []
  }
  for (const t of turns) {
    const known = sorted.length > 0 && t.n <= sorted.at(-1)!
    const day = dayOf(t.when)
    // Without a known end here, a new day of play starts a new session.
    if (!known && cur.length && day && lastDay && day !== lastDay && !(sorted.length && cur[0].n <= sorted.at(-1)!)) push()
    cur.push(t)
    lastDay = day
    if (sorted.includes(t.n)) push()
  }
  push()
  return out
}

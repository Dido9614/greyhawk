import type { GameState } from '../game/state'
import { heroSummary } from './prompt'

/** Frontmatter block (kept byte for byte) and the rest of the note. */
export function splitFrontmatterRaw(text: string): { fm: string; body: string } {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/.exec(text)
  return m ? { fm: m[0], body: text.slice(m[0].length) } : { fm: '', body: text }
}

export const SESSION_MARK = '## Край на сесия'

/** Journal entries written after the last "end of session" mark. */
export function entriesSinceMark(journal: string): string {
  const i = journal.lastIndexOf(SESSION_MARK)
  const tail = i >= 0 ? journal.slice(journal.indexOf('\n', i) + 1) : journal.replace(/^---[\s\S]*?---\s*/, '').replace(/^#\s.*\n/m, '')
  return tail.trim()
}

/** The ## sections of a note as written (heading → text), keeping their order. */
export function rawSections(body: string): { head: string; text: string }[] {
  const out: { head: string; text: string }[] = []
  const parts = body.split(/^(?=## )/m)
  for (const p of parts) {
    if (!p.startsWith('## ')) continue
    const nl = p.indexOf('\n')
    out.push({ head: (nl < 0 ? p : p.slice(0, nl)).slice(3).trim(), text: nl < 0 ? '' : p.slice(nl + 1).trim() })
  }
  return out
}

/** Sections Claude rewrites (replaced whole) and the one it adds to. */
export const REPLACED = ['Памет на ДМ-а', 'Текущо състояние', 'NPC-та', 'Тайни и улики', 'Ходове на злото']
const MEMORY_HINT = 'Паметта на ДМ-а е това, което ДМ-ът помни с всеки ход, затова пиши я сбито (до ~300 думи), като точки: накратко кампанията досега, отворените нишки и следи, обещания, дългове и врагове, какво знае героят, отношенията със спътниците и важните NPC-та. Махай вече приключеното, ако не е важно занапред.'
export const APPENDED = 'Какво се случи'

export function sessionNumber(solo: string): number {
  const nums = [...solo.matchAll(/Сесия\s+(\d+)/g)].map((m) => Number(m[1]))
  return (nums.length ? Math.max(...nums) : 0) + 1
}

export function buildSessionPrompt(solo: string, journal: string, game: GameState): string {
  const secs = rawSections(splitFrontmatterRaw(solo).body)
  const pick = (name: string) => secs.find((s) => s.head.startsWith(name))
  const n = sessionNumber(solo)
  const parts = [
    `Ти си ДМ на соло кампания по D&D в Грейхоук. Сесия ${n} приключи. Обнови дневника на кампанията от хрониката по-долу. Пиши на български, кратко и ясно, в стила на сегашния дневник (Markdown, Obsidian [[връзки]] където ги има).`,
    `Върни само един блок \`\`\`соло с JSON обект. Ключовете са имената на разделите:`,
    `- "${APPENDED}": нов подраздел, който започва с "### Сесия ${n} · <кратко заглавие>", после 4–8 номерирани точки. Той се ДОБАВЯ в края на раздела.`,
    ...REPLACED.map((r) => `- "${r}": целият нов текст на раздела (заменя стария). Пропусни ключа, ако разделът не се променя. В "Тайни и улики" отбележи разкритите с [x].`),
    `- "Памет на ДМ-а" се пише винаги. ${MEMORY_HINT}`,
    `## Състоянието на масата сега\n${heroSummary(game)}`,
    ...REPLACED.map((r) => pick(r)).filter(Boolean).map((s) => `## ${s!.head} (сега)\n${s!.text}`),
    `## Хроника на сесия ${n}\n${entriesSinceMark(journal) || '(празна)'}`,
  ]
  return parts.join('\n\n')
}

export interface SessionUpdate {
  [section: string]: string
}

export function extractSession(reply: string): { update: SessionUpdate | null; error?: string } {
  const m = [...reply.matchAll(/```[ \t]*(соло|json)?[ \t]*\r?\n([\s\S]*?)```/gi)].filter((b) => (b[1] ?? '').toLowerCase() === 'соло' || /^\s*\{/.test(b[2])).at(-1)
  if (!m) return { update: null, error: 'Няма блок ```соло в отговора.' }
  try {
    const raw = JSON.parse(m[2].trim())
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { update: null, error: 'Блокът не е JSON обект.' }
    const update: SessionUpdate = {}
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v.trim()) update[k] = v.trim()
    return { update }
  } catch (e) {
    return { update: null, error: 'Блокът не е валиден JSON: ' + (e as Error).message }
  }
}

/**
 * Writes the update into the solo note text: replaced sections get the new text,
 * "Какво се случи" gets the new session appended. Unknown sections are added at the end.
 */
export function applySession(solo: string, update: SessionUpdate): { text: string; changed: string[] } {
  const { fm, body } = splitFrontmatterRaw(solo)
  const changed: string[] = []
  let out = body
  for (const [key, value] of Object.entries(update)) {
    const re = new RegExp(`^## ${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm')
    const m = re.exec(out)
    if (!m) {
      out = out.replace(/\s*$/, `\n\n## ${key}\n${value}\n`)
      changed.push(`${key} (нов раздел)`)
      continue
    }
    const headLine = m[0].slice(0, m[0].indexOf('\n') + 1)
    const isAppend = key.startsWith(APPENDED)
    const nextText = isAppend ? `${m[1].replace(/\s*$/, '')}\n\n${value}\n\n` : `${value}\n\n`
    out = out.slice(0, m.index) + headLine + nextText + out.slice(m.index + m[0].length)
    changed.push(isAppend ? `${key} (добавено)` : key)
  }
  return { text: fm + out.replace(/\n{3,}/g, '\n\n'), changed }
}

export function markSessionEnd(journal: string, n: number, when = new Date()): string {
  const stamp = when.toLocaleDateString('bg-BG', { day: 'numeric', month: 'long', year: 'numeric' })
  return journal.replace(/\s*$/, '') + `\n\n${SESSION_MARK} ${n} · ${stamp}\n`
}

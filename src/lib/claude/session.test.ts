import { describe, expect, it } from 'vitest'
import { emptyGame } from '../game/state'
import { applySession, buildSessionPrompt, entriesSinceMark, extractSession, markSessionEnd, sessionNumber } from './session'

const SOLO = `---
dm_only: true
---
# Соло – Балмонд

## Текущо състояние
- HP 31/31

## Какво се случи (Сесия 1 · Пепел и мълния)
1. Уличката.

**Текуща сцена:** мазето.

## NPC-та
| Име | Кой е |
|---|---|
| Вериса | култистка |

## Тайни и улики (само за ДМ)
- [ ] Знакът е на Тариздун.

## Дневник на промените
- 13.12.26
`

const JOURNAL = `# Хроника\n\n### 1\nстаро\n\n## Край на сесия 1 · 13 декември\n\n### 2\nВериса проговори.\n\n### 3\nЖаравата е в Нулб.\n`

describe('session summary', () => {
  it('takes only entries after the last end mark and numbers the next session', () => {
    expect(entriesSinceMark(JOURNAL)).toBe('### 2\nВериса проговори.\n\n### 3\nЖаравата е в Нулб.')
    expect(entriesSinceMark('# Хроника\n\n### 1\nа')).toBe('### 1\nа')
    expect(sessionNumber(SOLO)).toBe(2)
  })

  it('builds a prompt with the current sections and the session journal', () => {
    const p = buildSessionPrompt(SOLO, JOURNAL, emptyGame())
    expect(p).toContain('Сесия 2 приключи')
    expect(p).toContain('## Тайни и улики (само за ДМ) (сега)\n- [ ] Знакът е на Тариздун.')
    expect(p).toContain('Жаравата е в Нулб.')
    expect(p).not.toContain('старо')
    expect(p).toContain('```соло')
  })

  it('replaces and appends sections, keeping frontmatter and the rest', () => {
    const { update } = extractSession('Ето:\n```соло\n{"Текущо състояние":"- HP 20/31","Какво се случи":"### Сесия 2 · Жаравата\\n1. Разпит.","Тайни и улики":"- [x] Знакът е на Тариздун.","Нещо ново":"текст"}\n```')
    const { text, changed } = applySession(SOLO, update!)
    expect(text.startsWith('---\ndm_only: true\n---\n')).toBe(true)
    expect(text).toContain('## Текущо състояние\n- HP 20/31\n\n## Какво се случи')
    expect(text).not.toContain('HP 31/31')
    expect(text).toContain('1. Уличката.\n\n**Текуща сцена:** мазето.\n\n### Сесия 2 · Жаравата\n1. Разпит.\n\n## NPC-та')
    expect(text).toContain('- [x] Знакът е на Тариздун.\n\n## Дневник на промените\n- 13.12.26')
    expect(text).toContain('## Нещо ново\nтекст')
    expect(text).toContain('| Вериса | култистка |')
    expect(changed).toEqual(['Текущо състояние', 'Какво се случи (добавено)', 'Тайни и улики', 'Нещо ново (нов раздел)'])
  })

  it('reports bad replies and marks the end of a session', () => {
    expect(extractSession('без блок').error).toContain('```соло')
    expect(extractSession('```соло\n{x}\n```').error).toContain('JSON')
    const j = markSessionEnd(JOURNAL, 2, new Date(2026, 11, 14))
    expect(entriesSinceMark(j)).toBe('')
  })
})

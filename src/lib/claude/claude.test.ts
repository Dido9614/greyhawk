import { describe, expect, it } from 'vitest'
import { emptyGame, type GameState } from '../game/state'
import { MemorySource } from '../vault/source'
import { Vault } from '../vault/vault'
import { appendJournal, applyChanges, describe as describeChanges, extractChanges } from './apply'
import { buildPrompt, cleanText, excerpt, journalTail, relevantNotes, sceneOf, sections, soloNote, tableSummary } from './prompt'

const SOLO = `---
dm_only: true
---
# Соло кампания – Балмонд

## Правила на масата
- D&D 2024 + домашни правила.

## Героят
**Балмонд** – аасимар, вярва в [[Хейронеус]].

## Текущо състояние
- HP 31/31

## Какво се случи
**Текуща сцена:** мазето на участъка, нощ. [[Капитан Валмарк|Валмарк]] иска обяснение.

## NPC-та
| Име | Кой е |
|---|---|
| Вериса | култистка |

## Тайни и улики (само за ДМ)
- [ ] Знакът е на култ на Тариздун.

## Ходове на злото
- Култът праща някого.
`

async function vault() {
  return Vault.load(
    new MemorySource('v', new Map<string, string>([
      ['0. DM/Соло – Балмонд.md', SOLO],
      ['4. Персонажи/Хейронеус.md', '---\naliases: [Архипаладинът]\n---\n# Хейронеус\nБог на рицарството. ![[x.webp]]\n```dataviewjs\nx\n```\nОще текст.'],
      ['3. Локации/Нир Див.md', '# Нир Див\nНай-голямото езеро.'],
      ['3. Локации/Иуз.md', '# Иуз\nЗемите на злия полубог.'],
      ['1. Записки/20 - Сесията.md', 'Хейронеус и Нир Див се споменават тук.'],
      ['_Система/Templates/Нир Див шаблон.md', 'шаблон'],
    ])),
  )
}

function game(): GameState {
  const g = emptyGame()
  g.hero = { name: 'Балмонд', hp: 31, maxHp: 31, tempHp: 0, ac: 15, speed: 30, conditions: [], notes: '', inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, resources: [{ name: 'Action Surge', cur: 1, max: 1, reset: 'short' }] }
  g.battle.tokens = [
    { id: 'balmond', name: 'Балмонд', kind: 'pc', x: 5, y: 6, size: 1, hp: 31, maxHp: 31, speed: 30, moved: 0, cond: '' },
    { id: 'verisa', name: 'Вериса', kind: 'foe', x: 5, y: 3, size: 1, hp: 6, maxHp: 22, speed: 30, moved: 0, cond: 'в окови' },
  ]
  return g
}

describe('prompt', () => {
  it('splits sections and cleans Obsidian syntax', () => {
    expect([...sections(SOLO).keys()]).toContain('Тайни и улики (само за ДМ)')
    expect(cleanText('[[Иуз Злият|Иуз]] и [[Нир Див]] ![[a.webp]] <b>x</b>\n> [!info]- Заглавие\n> текст')).toBe('Иуз и Нир Див  x\nЗаглавие\nтекст')
  })

  it('takes the scene from the game first, then from the solo note', async () => {
    const v = await vault()
    const g = game()
    expect(sceneOf(g, soloNote(v))).toBe('мазето на участъка, нощ. Валмарк иска обяснение.')
    g.scene = 'Нова сцена.'
    expect(sceneOf(g, soloNote(v))).toBe('Нова сцена.')
  })

  it('finds relevant notes by link, name, alias and Bulgarian endings, skipping sessions and system folders', async () => {
    const v = await vault()
    const r = relevantNotes(v, 'Питам я за Архипаладинът и за земите на Иуза край Нир Див.', ['0. DM/Соло – Балмонд.md'])
    expect(r).toEqual(expect.arrayContaining(['4. Персонажи/Хейронеус.md', '3. Локации/Нир Див.md', '3. Локации/Иуз.md']))
    expect(r).not.toContain('1. Записки/20 - Сесията.md')
    expect(r.some((p) => p.startsWith('_'))).toBe(false)
    expect(relevantNotes(v, 'нищо общо', [])).toEqual([])
  })

  it('summarises the table with distances in feet', () => {
    const s = tableSummary(game())
    expect(s).toContain('Вериса (verisa) в (5,3) · 6/22 HP · 15 фута от Балмонд · в окови')
    expect(s).toContain('квадрат = 5 фута')
  })

  it('builds a compact prompt with secrets only when asked', async () => {
    const v = await vault()
    const solo = soloNote(v)
    const notes = [v.notes.get('4. Персонажи/Хейронеус.md')!]
    const p = buildPrompt({ game: game(), solo, notes, journalTail: '### вчера\nБой в уличката.', action: 'Сплашвам Вериса: 17', includeSecrets: true })
    expect(p).toContain('## Ходът на играча\nСплашвам Вериса: 17')
    expect(p).toContain('## Бележка: Хейронеус\nБог на рицарството.')
    expect(p).not.toContain('dataviewjs')
    expect(p).toContain('Тариздун')
    expect(p).toContain('```игра')
    const noSecrets = buildPrompt({ game: game(), solo, notes: [], journalTail: '', action: '', includeSecrets: false })
    expect(noSecrets).not.toContain('Тариздун')
    expect(noSecrets.length).toBeLessThan(p.length)
  })

  it('cuts long notes and keeps only the last journal entries', async () => {
    const v = await vault()
    const n = { ...v.notes.get('3. Локации/Нир Див.md')!, body: '# Нир Див\n' + 'Изречение едно. '.repeat(200) }
    expect(excerpt(n, 300).length).toBeLessThan(320)
    expect(journalTail('# Х\n### 1\nа\n### 2\nб\n### 3\nв', 2)).toBe('### 2\nб\n### 3\nв')
  })
})

describe('apply', () => {
  const reply = `Вериса пребледнява и проговаря.\n\n1. Питаш за Учителя\n2. Тръгваш си\n\n\`\`\`игра\n{"scene":"Мазето, Вериса говори.","hero":{"hp":28,"resources":{"action surge":0,"Непознат":1}},"tokens":{"verisa":{"x":4,"hp":3},"nqma":{"x":1}},"add":[{"name":"Капитан Валмарк","kind":"ally","x":6,"y":6,"hp":20}],"round":6,"log":["Вериса проговаря"],"journal":"Балмонд сплаши Вериса."}\n\`\`\``

  it('extracts the block and keeps the story text apart', () => {
    const r = extractChanges(reply)
    expect(r.error).toBeUndefined()
    expect(r.changes?.round).toBe(6)
    expect(r.narrative).toContain('2. Тръгваш си')
    expect(r.narrative).not.toContain('```')
    expect(extractChanges('само текст').changes).toBeNull()
    expect(extractChanges('```игра\n{не е json}\n```').error).toContain('JSON')
  })

  it('describes and applies changes, skipping unknown ids', () => {
    const g = game()
    const c = extractChanges(reply).changes!
    const d = describeChanges(g, c)
    expect(d).toContain('Балмонд: HP 31 → 28')
    expect(d.some((x) => x.includes('„nqma“'))).toBe(true)
    expect(d.some((x) => x.includes('„Непознат“'))).toBe(true)
    applyChanges(g, c)
    expect(g.scene).toBe('Мазето, Вериса говори.')
    expect(g.hero.hp).toBe(28)
    expect(g.battle.tokens[0].hp).toBe(28)
    expect(g.hero.resources[0].cur).toBe(0)
    expect(g.battle.tokens.find((t) => t.id === 'verisa')).toMatchObject({ x: 4, y: 3, hp: 3 })
    expect(g.battle.tokens.find((t) => t.name === 'Капитан Валмарк')).toMatchObject({ kind: 'ally', hp: 20, maxHp: 20 })
    expect(g.battle.round).toBe(6)
    expect(g.log.at(-1)?.text).toBe('Вериса проговаря')
  })

  it('appends journal entries with a heading', () => {
    const first = appendJournal('', 'Първо.', new Date(2026, 11, 13, 22, 30))
    expect(first).toContain('# Хроника на соло играта')
    const second = appendJournal(first, 'Второ.')
    expect(journalTail(second, 1)).toContain('Второ.')
  })
})

describe('initiative in prompt and replies', () => {
  it('shows the order and applies init and turn', () => {
    const g = game()
    g.battle.tokens[0].init = 15
    g.battle.tokens[1].init = 9
    g.battle.turn = 'balmond'
    expect(tableSummary(g)).toContain('Инициатива: Балмонд 15 → Вериса 9 · на ход е Балмонд')
    const c = extractChanges('```игра\n{"add":[{"id":"g","name":"Гоблин","x":1,"y":1,"hp":7}],"init":{"g":12},"turn":"verisa"}\n```').changes!
    expect(describeChanges(g, c)).toEqual(['Нов жетон: Гоблин в (1,1)', 'Инициатива на Гоблин: 12', 'На ход: Вериса'])
    applyChanges(g, c)
    expect(g.battle.tokens.find((t) => t.id === 'g')?.init).toBe(12)
    expect(g.battle.turn).toBe('verisa')
  })
})

describe('state blocks never leak into the story', () => {
  it('hides cut-off blocks and reports them, and applies blocks without a closing fence', async () => {
    const { stripStateBlocks } = await import('./apply')
    const cut = 'Разказ.\n\n5. Друго: опиши свое действие.\n\n```json\n{\n  "scene": "Мазето",\n  "log": [\n    "Балмонд: Сплашване 19'
    const r = extractChanges(cut)
    expect(r.narrative).toBe('Разказ.\n\n5. Друго: опиши свое действие.')
    expect(r.changes).toBeNull()
    expect(r.error).toContain('отрязан')
    const noClose = extractChanges('Текст.\n```игра\n{"round": 3}\n')
    expect(noClose.changes).toEqual({ round: 3 })
    expect(noClose.narrative).toBe('Текст.')
    expect(stripStateBlocks('А\n```json\n{"a":1}\n```\nБ')).toBe('А\n\nБ')
    expect(stripStateBlocks('Код:\n```js\nlet a = 1\n```')).toContain('let a = 1') // other code stays
  })
})

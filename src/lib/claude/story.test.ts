import { describe, expect, it } from 'vitest'
import { appendTurn, dropLastTurn, extractOptions, lastReplyContext, parseStory } from './story'

const DM1 = `Вериса пребледнява.

— Учителят... наричат го Жаравата.

Какво правиш?

1. **Питаш** къде е Жаравата
2. Викаш капитан Валмарк
3) Тръгваш си
4. Или нещо друго.`

describe('story file', () => {
  it('appends turns with a header, then parses them back', () => {
    let md = ''
    const a = appendTurn(md, { actor: 'Балмонд', player: 'Сплашвам Вериса.\nСплашване 17.', dm: DM1, when: new Date(2026, 11, 14, 0, 20) })
    md = a.text
    expect(a.n).toBe(1)
    expect(md).toContain('# Разказ на соло играта')
    expect(md).toContain('> **Балмонд:** Сплашвам Вериса.\n> Сплашване 17.')
    md = appendTurn(md, { actor: 'Балмонд', player: '1', dm: 'Тя казва: в Нулб.' }).text
    const turns = parseStory(md)
    expect(turns.map((t) => t.n)).toEqual([1, 2])
    expect(turns[0]).toMatchObject({ actor: 'Балмонд', player: 'Сплашвам Вериса.\nСплашване 17.' })
    expect(turns[0].dm).toContain('Жаравата')
    expect(turns[0].dm).not.toContain('Сплашване')
    expect(turns[1]).toMatchObject({ player: '1', dm: 'Тя казва: в Нулб.' })
  })

  it('reads options at the end of a reply, ignoring the lead-in and "или нещо друго"', () => {
    expect(extractOptions(DM1)).toEqual(['Питаш къде е Жаравата', 'Викаш капитан Валмарк', 'Тръгваш си', 'Или нещо друго.'])
    expect(extractOptions('Само разказ.\n\n1. Едно\n2. Две\n\nИли нещо друго.')).toEqual(['Едно', 'Две'])
    expect(extractOptions('Без опции.')).toEqual([])
    expect(extractOptions('Текст.\n\n1. А\n2. Б\n\n*Промени на масата:* HP 31 → 30')).toEqual(['А', 'Б'])
    expect(extractOptions('1. По средата\n\nПосле проза.')).toEqual([])
  })

  it('gives the last reply as context and can drop the last turn', () => {
    let md = appendTurn('', { actor: 'Б', player: 'а', dm: 'първи' }).text
    md = appendTurn(md, { actor: 'Б', player: 'б', dm: 'втори\n\n*Промени на масата:* HP 31 → 30' }).text
    expect(lastReplyContext(parseStory(md))).toBe('Б: б\nДМ: втори')
    const back = dropLastTurn(md)
    expect(parseStory(back).map((t) => t.dm)).toEqual(['първи'])
    expect(dropLastTurn('без ходове')).toBe('без ходове')
  })
})

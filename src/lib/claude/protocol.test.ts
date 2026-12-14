import { describe, expect, it } from 'vitest'
import { emptyGame, parseGame, serializeGame } from '../game/state'
import { applyChanges, describe as describeChanges, extractChanges } from './apply'
import { heroSummary } from './prompt'
import { appendTurn, parseStory } from './story'

describe('places, goals, quests, XP and roll requests', () => {
  it('describes and applies them, and keeps them in the save file', () => {
    const g = emptyGame()
    g.hero.name = 'Балмонд'
    g.quests = [{ text: 'Предай писмото на Тамас Вейл', done: false }]
    const c = extractChanges('Текст\n```игра\n{"location":"Мазето на участъка","objective":"Разбери кой е Учителят","quests":[{"text":"Предай писмото на Тамас Вейл","done":true},{"text":"Намери Жаравата","done":false}],"xp":50,"roll":{"label":"Сплашване","formula":"d20+1","mode":"adv"}}\n```').changes!
    expect(describeChanges(g, c)).toEqual([
      'Място: Мазето на участъка',
      'Цел: Разбери кой е Учителят',
      'Изпълнен куест: Предай писмото на Тамас Вейл',
      'Нов куест: Намери Жаравата',
      '+50 XP',
      'Хвърли: Сплашване d20+1 с предимство',
    ])
    applyChanges(g, c)
    expect(g).toMatchObject({ location: 'Мазето на участъка', objective: 'Разбери кой е Учителят', roll: { label: 'Сплашване', formula: 'd20+1', mode: 'adv' } })
    expect(g.hero.xp).toBe(50)
    expect(g.quests.map((q) => q.done)).toEqual([true, false])
    expect(heroSummary(g)).toContain('Куестове: [x] Предай писмото на Тамас Вейл; [ ] Намери Жаравата')
    const back = parseGame(serializeGame(g))
    expect(back.roll).toEqual({ label: 'Сплашване', formula: 'd20+1', mode: 'adv' })
    expect(back.hero.xp).toBe(50)
    applyChanges(g, extractChanges('```игра\n{"log":["x"]}\n```').changes!)
    expect(g.roll).toBeNull() // a request lasts one turn
  })
})

describe('story: scene titles and events', () => {
  it('writes and reads them apart from the narration', () => {
    const md = appendTurn('', { actor: 'Б', player: 'влизам', dm: 'Тъмно е.\n\n1. Пали факла', scene: 'Мазето', events: ['+50 XP', 'Вериса: HP 6 → 3'] }).text
    expect(md).toContain('### Сцена: Мазето\n\nТъмно е.')
    const [t] = parseStory(md)
    expect(t).toMatchObject({ scene: 'Мазето', dm: 'Тъмно е.\n\n1. Пали факла', events: ['+50 XP', 'Вериса: HP 6 → 3'] })
  })
})

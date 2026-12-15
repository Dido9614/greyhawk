import { dateText, moons, seasonOf } from '../game/extras'
import { feet, initiativeOrder, mapFeet, moneyText, type GameState, type Token } from '../game/state'
import type { ParsedNote } from '../vault/parse'
import type { Vault } from '../vault/vault'

export const JOURNAL_PATH = '0. DM/Соло/Хроника.md'

/** Splits a note body into `## Heading` sections (heading text → content). */
export function sections(body: string): Map<string, string> {
  const out = new Map<string, string>()
  const parts = body.split(/^##\s+/m)
  for (const part of parts.slice(1)) {
    const nl = part.indexOf('\n')
    const head = (nl < 0 ? part : part.slice(0, nl)).trim()
    out.set(head, (nl < 0 ? '' : part.slice(nl + 1)).trim())
  }
  return out
}

export function findSection(secs: Map<string, string>, ...names: string[]): string {
  for (const [k, v] of secs) if (names.some((n) => k.toLowerCase().includes(n.toLowerCase()))) return v
  return ''
}

/** Plain-ish text for the prompt: no frontmatter-only syntax, images, Dataview, HTML or wiki-link brackets. */
export function cleanText(md: string): string {
  return md
    .replace(/```(dataviewjs|dataview|meta-bind[\w-]*)[\s\S]*?```/g, '')
    .replace(/%%[\s\S]*?%%/g, '')
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[([^\]|#]*)(#[^\]|]*)?\|([^\]]*)\]\]/g, '$3')
    .replace(/\[\[([^\]|#]*)(#[^\]|]*)?\]\]/g, (_m, a: string, h?: string) => a || (h ? h.slice(1) : ''))
    .replace(/^>\s?\[!([\w-]+)\][+-]?\s*/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** First part of a note, cut at a paragraph or sentence boundary. */
export function excerpt(note: ParsedNote, max = 700): string {
  // Callouts (infoboxes, DM tips, Dataview panels) are mostly metadata: leave them out of excerpts.
  const body = note.body.replace(/^#\s.*\n/, '').replace(/^>.*(\n|$)/gm, '')
  const text = cleanText(body)
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const at = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('. '))
  return (at > max * 0.5 ? cut.slice(0, at + 1) : cut).trim() + ' …'
}

export function soloNote(vault: Vault): ParsedNote | undefined {
  return [...vault.notes.values()].find((n) => /^Соло(\s|$|[–-])/i.test(n.name))
}

export function sceneOf(game: GameState, solo?: ParsedNote): string {
  if (game.scene.trim()) return game.scene.trim()
  const m = solo && /\*\*Текуща сцена:\*\*\s*([^\n]+)/.exec(solo.body)
  return m ? cleanText(m[1]) : ''
}

/**
 * Notes worth sending with this turn: those linked from or named in the given text.
 * A note title (3+ letters) counts when it appears in the text; titles are matched as
 * prefixes of words, so Bulgarian endings ("Иуза", "Хомлет") still match.
 */
export function relevantNotes(vault: Vault, text: string, exclude: string[] = [], limit = 4): string[] {
  const low = text.toLowerCase()
  const scores = new Map<string, number>()
  const bump = (p: string | undefined, n: number) => {
    if (!p || !p.endsWith('.md') || exclude.includes(p)) return
    if (p.split('/').some((s) => s.startsWith('_'))) return
    scores.set(p, (scores.get(p) ?? 0) + n)
  }
  for (const m of text.matchAll(/\[\[([^\]|#]+)/g)) bump(vault.resolve(m[1].trim()), 5)
  for (const n of vault.notes.values()) {
    if (/Записки|Сесия/i.test(n.folder) || /^\d+\s*-\s*Сесия/i.test(n.name)) continue
    for (const name of new Set([n.name, n.title, ...n.aliases])) {
      if (name.length < 3) continue
      const re = new RegExp('(^|[^\\p{L}])' + name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u')
      if (re.test(low)) {
        bump(n.path, 2 + Math.min(3, name.length / 6))
        break
      }
    }
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([p]) => p)
}

function tokenLine(t: Token, hero: Token | undefined, ft: number): string {
  const parts = [`${t.name} (${t.id}) в (${t.x},${t.y})`, `${t.hp}/${t.maxHp} HP`]
  if (hero && hero.id !== t.id) parts.push(`${feet(hero, t, ft)} фута от ${hero.name}`)
  if (t.moved) parts.push(`изминал ${t.moved}/${t.speed} ф. този ход`)
  if (t.cond) parts.push(t.cond)
  if (t.hidden) parts.push('скрит от героя')
  if (t.stat) parts.push('статблок ' + t.stat.split('/').pop()!.replace(/\.md$/, ''))
  return '- ' + parts.join(' · ')
}

export function tableSummary(game: GameState): string {
  const b = game.battle
  const ft = mapFeet(game)
  const hero = b.tokens.find((t) => t.kind === 'pc')
  const map = b.map ? b.map.split('/').pop()!.replace(/\.\w+$/, '') : 'празна мрежа'
  const lines = [`Карта: ${map} · квадрат = ${ft} фута · рунд ${b.round}`]
  if (b.tokens.length) lines.push(...b.tokens.map((t) => tokenLine(t, hero, ft)))
  const order = initiativeOrder(game)
  if (order.length) {
    const cur = order.find((t) => t.id === b.turn)
    lines.push(`Инициатива: ${order.map((t) => `${t.name} ${t.init}`).join(' → ')}${cur ? ` · на ход е ${cur.name}` : ''}`)
  }
  if (b.areas.length) lines.push('Зони: ' + b.areas.map((a) => `${a.label || a.shape} ${a.size} ф. при (${a.cx.toFixed(1)},${a.cy.toFixed(1)})`).join('; '))
  return lines.join('\n')
}

export function partySummary(game: GameState): string {
  if (!game.party.length) return ''
  return game.party
    .map((m) => {
      const bond = `отношение към героя ${(m.bond ?? 0) > 0 ? '+' : ''}${m.bond ?? 0}${m.bondNote ? ` (${m.bondNote})` : ''}`
      return `- ${m.name} (${m.id})${m.role ? ', ' + m.role : ''}: ${m.hp}/${m.maxHp} HP, AC ${m.ac}${m.cond ? ', ' + m.cond : ''} · ${bond}`
    })
    .join('\n')
}

export function heroSummary(game: GameState): string {
  const h = game.hero
  const quests = game.quests.length ? 'Куестове: ' + game.quests.map((q) => (q.done ? '[x] ' : '[ ] ') + q.text).join('; ') : ''
  const res = h.resources.map((r) => `${r.name} ${r.cur}/${r.max}`).join(', ')
  return [
    `${h.name}: ${h.hp}/${h.maxHp} HP${h.tempHp ? ` (+${h.tempHp} временни)` : ''}, AC ${h.ac}, скорост ${h.speed} ф.`,
    res && `Ресурси: ${res}`,
    h.conditions.length ? `Състояния: ${h.conditions.join(', ')}` : '',
    typeof h.xp === 'number' ? `XP: ${h.xp}${h.level ? ` (ниво ${h.level})` : ''}` : '',
    h.hp === 0 ? `На 0 HP: спасявания срещу смърт ${h.death?.s ?? 0}/3 успеха, ${h.death?.f ?? 0}/3 провала (играчът ги хвърля)` : '',
    h.concentration ? `Концентрация: ${h.concentration}` : '',
    h.spells?.length ? `Заклинания (атака ${h.spellAttack !== undefined ? (h.spellAttack >= 0 ? '+' : '') + h.spellAttack : '?'}, DC ${h.spellDc ?? '?'}): ` + h.spells.map((sp) => `${sp.name} (${sp.level ? sp.level + '-во' : 'заговор'}${sp.free ? ', безплатно веднъж' : ''})`).join(', ') : '',
    game.date ? `Дата: ${dateText(game.date)} (${seasonOf(game.date)}; Луна: ${moons(game.date).luna}, Селене: ${moons(game.date).celene})` : '',
    game.factions && Object.keys(game.factions).length ? 'Репутация: ' + Object.entries(game.factions).map(([k, f]) => `${k} ${f.rep > 0 ? '+' : ''}${f.rep}${f.why ? ` (${f.why})` : ''}`).join('; ') : '',
    game.travel?.on ? `Пътува към ${game.travel.dest || '?'}, ден ${game.travel.day}` : '',
    game.downtime ? `Престой: ${game.downtime.mop} MoP, ${game.downtime.days} свободни дни${game.downtime.training ? `, обучение „${game.downtime.training.name}“ ${game.downtime.training.done}/${game.downtime.training.total} дни` : ''}` : '',
    `Пари: ${moneyText(h.money)}`,
    h.inventory?.length ? 'Снаряжение: ' + h.inventory.map((i) => `${i.name}${i.qty !== 1 ? ' ×' + i.qty : ''}${i.equipped ? ' (в ръка/облечено)' : ''}`).join(', ') : '',
    game.location ? `Място: ${game.location}` : '',
    game.objective ? `Цел: ${game.objective}` : '',
    quests,
    h.notes,
  ]
    .filter(Boolean)
    .join('\n')
}

export const SCHEMA = `{
  "scene": "1–3 изречения: къде е героят и какво става сега",
  "location": "кратко име на мястото, само ако се смени (напр. Мазето на участъка)",
  "objective": "текущата цел на героя, ако се промени",
  "quests": [ { "text": "куест", "done": false } ],
  "xp": 50,
  "roll": { "label": "Сплашване", "formula": "d20+1", "mode": "adv" },
  "hero": { "hp": 24, "tempHp": 0, "conditions": ["отровен"], "resources": { "Action Surge": 0, "Клетки 1-во ниво": 1 }, "concentration": "Bless", "death": { "s": 1, "f": 0 } },
  "travel": { "on": true, "day": 3, "dest": "Нулб" },
  "time": { "days": 1 },
  "clues": ["няколко думи от уликата, която героят току-що откри"],
  "factions": { "Гилдия на крадците": { "rep": -1, "why": "видяха го да предава техен човек" } },
  "area": "5",
  "npc": { "Капитан Валмарк": { "att": "уважава го", "note": "Балмонд обеща да намери Учителя" } },
  "rumors": ["В Солтмарш говорят, че в стария имот на алхимика светят призрачни светлини"],
  "downtime": { "mop": 3, "days": 2, "training": { "name": "Език: дворфски", "done": 4, "total": 10 } },
  "tokens": { "<id>": { "x": 5, "y": 4, "hp": 3, "cond": "повален", "hidden": false } },
  "join": [ { "id": "valmark", "name": "Капитан Валмарк", "role": "човек, войн", "hp": 20, "ac": 16 } ],
  "leave": ["<id на спътник>"],
  "party": { "<id на спътник>": { "hp": 12, "cond": "ранен", "bond": 1, "bondNote": "оцени, че я спаси" } },
  "add": [ { "id": "bandit-2", "name": "Разбойник", "kind": "foe", "stat": "Bandit", "x": 3, "y": 2 } ],
  "gain": [ { "name": "Potion of Healing", "qty": 1 } ],
  "lose": [ { "name": "Rope", "qty": 1 } ],
  "money": { "gp": -5, "sp": 12 },
  "map": "<име на карта от списъка „Карти“>",
  "remove": ["<id>"],
  "round": 6,
  "init": { "<id>": 14 },
  "turn": "<id на този, който е на ход след твоя отговор>",
  "log": ["кратък ред за дневника на масата"],
  "journal": "2–4 изречения за хрониката: какво се случи в този ход"
}`

export interface PromptInput {
  game: GameState
  solo?: ParsedNote
  notes: ParsedNote[]
  journalTail: string
  action: string
  includeSecrets: boolean
  /** The previous turn (player + DM), so the thread and option numbers carry over. */
  lastReply?: string
  /** Rules text from the vault: statblocks on the table, gear of the hero. */
  refs?: { title: string; text: string }[]
  /** Battle maps the DM may switch to (file names). */
  maps?: string[]
  /** The adventure the map on the table comes from: its room key, and the area the hero is in. */
  adventure?: { title: string; areas: string; area?: { name: string; text: string } }
  /** Rumours from the notes the hero has not heard yet (the DM may drop them in talk). */
  rumors?: string[]
}

/** NPC memories worth sending: companions, and NPCs named in the scene, the move or the last reply. */
export function npcMemory(i: Pick<PromptInput, 'game' | 'action' | 'lastReply'>, scene = ''): string {
  const all = Object.entries(i.game.npcs ?? {})
  if (!all.length) return ''
  const hay = `${i.action} ${i.lastReply ?? ''} ${scene} ${i.game.party.map((m) => m.name).join(' ')}`.toLowerCase()
  const word = (name: string) => name.split(/\s+/).filter((w) => w.length >= 3)
  const pick = all.filter(([name]) => word(name).some((w) => hay.includes(w.toLowerCase())))
  return pick
    .slice(0, 8)
    .map(([name, m]) => `- ${name}${m.att ? ` (${m.att})` : ''}: ${m.notes.slice(-4).join('; ') || 'без бележки'}`)
    .join('\n')
}

/** The prompt split for the API: fixed instructions (system) and this turn's material (user). */
/**
 * The prompt in three parts: the system rules, the context that rarely changes during a scene (cached by the API,
 * so later turns pay about a tenth for it), and what changes every turn.
 */
export function buildPromptParts(i: PromptInput): { system: string; context: string; volatile: string; user: string } {
  const secs = i.solo ? sections(i.solo.body) : new Map<string, string>()
  const heroSheet = cleanText(findSection(secs, 'Героят'))
  const rules = cleanText(findSection(secs, 'Правила на масата'))
  const npcs = cleanText(findSection(secs, 'NPC'))
  const secrets = cleanText(findSection(secs, 'Тайни'))
  const evil = cleanText(findSection(secs, 'Ходове на злото'))
  const memory = cleanText(findSection(secs, 'Памет'))
  const scene = sceneOf(i.game, i.solo)

  const system: string[] = []
  const out: string[] = []
  system.push(
    `Ти си ДМ на соло игра по D&D 2024 в света на Грейхоук (576 CY). Отговаряй на български.`,
    `Стил: кратко и живо описание (до ~200 думи), реакциите на NPC-тата, после 3–5 опции, всяка на отделен ред като „1. …“, „2. …“ (играчът може да отговори само с номер). Когато трябва хвърляне от играча, сложи го в "roll" (formula като d20+5 или 2d6+3; mode adv/dis при предимство/неизгода; трудността не я казвай) и спри разказа там, докато играчът хвърли. За NPC-тата хвърляш ти и показваш резултата. "quests" е целият списък (със старите), "xp" е спечеленото в този ход. Не издавай тайните направо; разкривай ги чрез улики. Промените по спътниците пиши в "party", новите в "join", напусналите в "leave".`,
    `Спътниците от групата ги водиш изцяло ти, като всички NPC-та. Те говорят, имат свое мнение и цели, и сами решават какво да правят. Играчът управлява само своя герой. Той може да ги помоли или да им даде съвет, но те го следват само ако това им пасва. Опциите ти са само за героя на играча, никога за спътниците. В боя на хода на спътник ти избираш действието му според характера му, хвърляш атаките и щетите му, местиш жетона му ("tokens") и пишеш щетите по враговете. Ако в боя след хода на играча следват спътници или врагове, изиграй всичките им ходове в същия отговор по реда на инициативата, докато отново дойде ред на героя на играча. Сложи "turn" на него и вдигни "round", когато започва нов рунд. Спътник на 0 HP пада в безсъзнание. Тогава ти хвърляш спасителните му хвърляния срещу смърт и ги пишеш в "cond".`,
    `Правилата са D&D 2024 по SRD от трезора. Статблоковете на чудовищата на масата и правилата за снаряжението на героя (оръжия, майсторства, предмети) са в разделите „Статблок“ и „Снаряжение“ на хода: ползвай точно тях. За всеки нов враг или NPC за бой давай "stat" с точното английско име на статблока от Monster Manual 2024 (Bandit, Guard, Cultist, Goblin Warrior…); HP и инициативата сайтът взима от него, затова "hp" давай само ако се различава. Предметите в "gain" и "lose" пиши с английското SRD име (Potion of Healing, Rope, Shortsword), освен ако предметът е уникален за историята. Парите са промяна: "money": {"gp": -5}. Смени картата с "map" само с име от списъка „Карти“.`,
    `Заклинанията на героя: когато ги прави, той харчи клетка ("resources", напр. "Клетки 1-во ниво") и при концентрация сложи "hero.concentration" (null, когато свърши). При 0 HP героят хвърля спасявания срещу смърт сам; ти само разказваш. Пътуването ("travel") и престоят ("downtime") следвай по правилата от бележките, които идват с хода; сайтът сам тегли времето и случайните срещи от таблиците.`,
    `Времето: когато минава време (път, почивка, престой), пиши "time": {"days": N}; за точна дата "time": {"date": "4 Growfest 576"}. Дните на пътя сайтът брои сам. Луните (Луна и Селене) влияят на нощите, ликантропите и празниците. Когато героят открие тайна или улика от „Тайни и улики“, сложи няколко думи от нея в "clues". Репутацията с фракциите е от −3 до +3; сменяй я в "factions" (с име от бележките за гилдии и фракции) само след дела, за които фракцията научава. XP: не давай "xp" за победени врагове със статблок, сайтът го дава сам по статблоковете; "xp" е само за цели, куестове и находчивост.`,
    `NPC-тата помнят: когато важен NPC промени отношението си към героя или научи, обещае или получи нещо, запиши го в "npc" (кратко "att" за отношението и една бележка "note"). Тези спомени идват обратно, щом NPC-то се появи. Когато героят чуе слух, сложи го в "rumors" с едно изречение.`,
    `Отношенията на спътниците към героя са от −3 (враждебен) до +3 (предан). Сменяй ги в "party" ("bond" и кратка причина "bondNote") само след решения, които имат значение за този спътник, и с най-много 1 на ход. При −2 и по-малко спътникът спори, не помага охотно и може да си тръгне ("leave"). При +2 и повече рискува за героя и споделя лични тайни.`,
    `Накрая добави блок \`\`\`игра с JSON само с това, което се промени (пропусни ненужните полета). Позициите са в квадрати (x — колона, y — ред). Схема:\n\`\`\`\n${SCHEMA}\n\`\`\``,
  )
  if (rules) system.push(`## Правила на масата\n${rules}`)
  // Rarely changes within a scene: cached.
  const ctx: string[] = []
  if (memory) ctx.push(`## Памет на ДМ-а (досега в кампанията)\n${memory}`)
  if (heroSheet) ctx.push(`## Листът на героя\n${heroSheet}`)
  if (npcs) ctx.push(`## NPC-та\n${npcs}`)
  if (i.includeSecrets && (secrets || evil)) ctx.push(`## Само за ДМ\n${[secrets, evil && 'Ходове на злото:\n' + evil].filter(Boolean).join('\n')}`)
  for (const n of i.notes) ctx.push(`## Бележка: ${n.title}\n${excerpt(n)}`)
  if (i.maps?.length) ctx.push(`## Карти\n${i.maps.join(' · ')}`)
  if (i.adventure) ctx.push(`## Ключ на картата (${i.adventure.title})\nЗоните на картата на масата: ${i.adventure.areas}\nКогато героят влезе в номерирана зона, сложи "area" с номера ѝ; текстът на зоната идва със следващия ход.`)
  // Changes every turn.
  out.push(`## Героят\n${heroSummary(i.game)}`)
  const party = partySummary(i.game)
  if (party) out.push(`## Групата (спътници)\n${party}`)
  out.push(`## Масата\n${tableSummary(i.game)}`)
  if (scene) out.push(`## Сцена\n${scene}`)
  if (i.adventure?.area) out.push(`## Зона ${i.adventure.area.name} (където е героят; следвай я, без да издаваш скритото преди време)\n${i.adventure.area.text}`)
  const mem = npcMemory(i, scene)
  if (mem) out.push(`## Какво помнят NPC-тата\n${mem}`)
  if (i.rumors?.length) out.push(`## Слухове, които героят още не е чул (пускай ги естествено в разговори)\n${i.rumors.map((r) => '- ' + r).join('\n')}`)
  if (i.journalTail.trim()) out.push(`## Хроника (последно)\n${i.journalTail.trim()}`)
  for (const r of i.refs ?? []) out.push(`## ${r.title}\n${r.text}`)
  const last = i.game.log.slice(-6).map((e) => '- ' + e.text).join('\n')
  if (last) out.push(`## Последно на масата\n${last}`)
  if (i.lastReply?.trim()) {
    const lr = i.lastReply.trim()
    out.push(`## Предишният ход\n${lr.length > 1600 ? '…' + lr.slice(-1600) : lr}`)
  }
  out.push(`## Ходът на играча\n${i.action.trim() || '(продължи сцената)'}`)
  const context = ctx.join('\n\n')
  const volatile = out.join('\n\n')
  return { system: system.join('\n\n'), context, volatile, user: [context, volatile].filter(Boolean).join('\n\n') }
}

/** The whole prompt as one text, for copying into a chat by hand. */
export function buildPrompt(i: PromptInput): string {
  const p = buildPromptParts(i)
  return p.system + '\n\n' + p.user
}

/** Last entries of the journal note (everything after the last few "### " headings). */
export function journalTail(text: string, entries = 4, maxChars = 1500): string {
  const parts = text.split(/^### /m).slice(1)
  const tail = parts.slice(-entries).map((p) => '### ' + p.trim()).join('\n')
  return tail.length > maxChars ? '…' + tail.slice(-maxChars) : tail
}

/** Rough token estimate for Bulgarian text (Cyrillic costs more tokens per character). */
export function estimateTokens(text: string): number {
  return Math.round(text.length / 2.6)
}

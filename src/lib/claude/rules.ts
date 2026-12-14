/**
 * "Ask about a rule": a short answer from the SRD 2024 notes in the vault and the table's own rules,
 * with the cheap model, without moving the story on.
 */
import type { ParsedNote } from '../vault/parse'
import type { Vault } from '../vault/vault'
import { conditionNames } from '../game/state'
import { cleanText } from './prompt'

export const RULES_MODEL = 'claude-haiku-5-5'

/** Bulgarian words → SRD note names (Rules, Actions, Common Terms…). */
const TERMS: [RegExp, string[]][] = [
  [/сграбч|хвана|захват|grapple/i, ['Grappled', 'Unarmed Strike']],
  [/скри|промък|hide|stealth/i, ['Hide', 'Invisible', 'Stealth']],
  [/възможност|opportunity/i, ['Opportunity Attacks', 'Reaction']],
  [/помощ|помогн|help/i, ['Help']],
  [/бяг|тича|dash/i, ['Dash']],
  [/отстъп|откъсв|disengage/i, ['Disengage']],
  [/укрив|отбран|dodge/i, ['Dodge']],
  [/концентрац/i, ['Concentration']],
  [/кратък отдих|кратка почивка|short rest/i, ['Short Rest']],
  [/дълъг отдих|дълга почивка|long rest/i, ['Long Rest']],
  [/пада|falling/i, ['Falling']],
  [/задуш|дъх|suffocat/i, ['Suffocation']],
  [/прикрити|покрити|cover/i, ['Cover']],
  [/предимств|advantage/i, ['Advantage']],
  [/неизгод|disadvantage/i, ['Disadvantage']],
  [/изтощ|exhaust/i, ['Exhaustion']],
  [/смърт|death/i, ['Death Saving Throws', 'Unconscious']],
  [/инициатив/i, ['Initiative']],
  [/реакци/i, ['Reaction']],
  [/бонус действие|bonus action/i, ['Bonus Action']],
  [/лекув|лечение|heal/i, ['Healing', 'Hit Points']],
  [/плув|swim/i, ['Swimming', 'Deep Water']],
  [/катер|climb/i, ['Climbing']],
  [/скок|скача|jump/i, ['Jumping', 'Long Jump', 'High Jump']],
  [/тъмно зрени|darkvision/i, ['Darkvision']],
  [/светлин|тъмнин|мрак/i, ['Bright Light', 'Dim Light', 'Darkness', 'Heavily Obscured']],
  [/атак|attack/i, ['Attack']],
  [/повал|prone/i, ['Prone']],
  [/импровиз|improvised/i, ['Improvised Weapons']],
  [/невъоръж|юмрук|unarmed/i, ['Unarmed Strike']],
  [/отвара|potion/i, ['Potion of Healing']],
  [/майсторств|mastery/i, ['Weapon Mastery']],
  [/ритуал|ritual/i, ['Ritual']],
  [/настройв|attune/i, ['Attunement']],
  [/критич|critical/i, ['Critical Hit']],
  [/обхват|разстояни|range/i, ['Range']],
]

function bySrdName(vault: Vault, name: string): ParsedNote | undefined {
  const want = name.toLowerCase()
  let best: ParsedNote | undefined
  for (const n of vault.notes.values()) {
    if (n.name.toLowerCase() !== want) continue
    if (!best || (/\/SRD\//.test(n.path) && !/\/SRD\//.test(best.path))) best = n
  }
  return best
}

/** Notes that probably hold the answer: named terms, conditions, English words that are note names, the table's rules. */
export function rulesSources(vault: Vault, q: string, max = 5): ParsedNote[] {
  const names = new Set<string>()
  for (const [re, list] of TERMS) if (re.test(q)) list.forEach((x) => names.add(x))
  for (const en of conditionNames(q)) names.add(en)
  for (const w of q.match(/[A-Z][a-zA-Z']+(?:\s+[A-Z][a-zA-Z']+)*/g) ?? []) names.add(w)
  const out: ParsedNote[] = []
  for (const name of names) {
    const n = bySrdName(vault, name)
    if (n && !out.includes(n)) out.push(n)
    if (out.length >= max) break
  }
  return out
}

export function buildRulesPrompt(vault: Vault, q: string): { system: string; user: string; sources: ParsedNote[] } {
  const sources = rulesSources(vault, q)
  const house = [...vault.notes.values()].find((n) => /^General Rules$/i.test(n.name))
  const parts = [
    ...sources.map((n) => `## ${n.title}\n${cleanText(n.body).slice(0, 1600)}`),
    house ? `## Правилата на масата (имат предимство пред SRD)\n${cleanText(house.body).slice(0, 2500)}` : '',
    `## Въпросът\n${q.trim()}`,
  ].filter(Boolean)
  return {
    system:
      'Ти си справочник по правилата на D&D 2024 (SRD 5.2) за соло игра. Отговаряй на български, кратко (до 120 думи), точно и практично: какво става и какво хвърля играчът. Ползвай бележките, които получаваш; правилата на масата имат предимство. Ако отговорът не е в тях, кажи какво гласят правилата от 2024 и че е по памет. Не разказвай история и не предлагай опции.',
    user: parts.join('\n\n'),
    sources,
  }
}

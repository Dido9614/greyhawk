<script lang="ts">
  import DOMPurify from 'dompurify'
  import { tick, untrack } from 'svelte'
  import { app } from '../lib/app.svelte'
  import { appendJournal, applyChanges, describe, extractChanges, stripStateBlocks } from '../lib/claude/apply'
  import { addSpent, ApiError, callClaude, callClaudeWhole, cost, loadSettings, spent } from '../lib/claude/api'
  import { buildPrompt, buildPromptParts, estimateTokens, JOURNAL_PATH, journalTail, relevantNotes, sceneOf, soloNote } from '../lib/claude/prompt'
  import ApiSettings from './ApiSettings.svelte'
  import BattleMap from './table/BattleMap.svelte'
  import DdbImport from './table/DdbImport.svelte'
  import HeroPanel from './table/HeroPanel.svelte'
  import InitiativePanel from './table/InitiativePanel.svelte'
  import PartyPanel from './table/PartyPanel.svelte'
  import SheetPanel from './table/SheetPanel.svelte'
  import Avatar from './Avatar.svelte'
  import QuickBar from './QuickBar.svelte'
  import DiceShow from './DiceShow.svelte'
  import { prefs } from '../lib/prefs.svelte'
  import { rolls } from '../lib/rolls.svelte'
  import { toasts, toastKind } from '../lib/toast.svelte'
  import { groupSessions } from '../lib/claude/story'
  import { areasOf, areaText, findArea, mapSource, rumorsIn, sameRumor } from '../lib/game/adventure'
  import { cleanText } from '../lib/claude/prompt'
  import { findMap, linkNotes, mapChoices, mapName, srdRefs } from '../lib/game/srd'
  import { crOf, downtimeNote, encounterTables, gearOf, regionFor, seasonOfMonth, SEASONS, travelDay, type Season } from '../lib/game/travel'
  import { buildRulesPrompt, RULES_MODEL } from '../lib/claude/rules'
  import { replaceTurn } from '../lib/claude/story'
  import { addDays, awardXp, dateText, difficulty, factionList, findFaction, GH_MONTHS, markClues, monthOf, moons, parseClues, portraitOf, seasonOf, spellArea, toDoy, tokensInArea } from '../lib/game/extras'
  import { fogRect, fogOf, levelProgress, type Area, type AreaShape } from '../lib/game/state'
  import { addLog, changeItems, parseGame, serializeGame } from '../lib/game/state'
  import TokenList from './table/TokenList.svelte'
  import { modeLabel, roll, type Mode, type RollResult } from '../lib/game/dice'
  import { initiativeOrder } from '../lib/game/state'
  import { applySession, buildSessionPrompt, entriesSinceMark, extractSession, markSessionEnd, sessionNumber } from '../lib/claude/session'
  import { appendTurn, extractOptions, lastReplyContext, parseStory, STORY_PATH } from '../lib/claude/story'
  import type { GameState } from '../lib/game/state'
  import { createRenderer, noteHref } from '../lib/vault/render'

  const vault = $derived(app.vault!)
  const store = $derived(app.game)
  const solo = $derived(soloNote(vault))
  const renderer = createRenderer()

  // ---------- Files: story and journal ----------
  let story = $state('')
  let journal = $state('')
  const read = (p: string) => vault.source.readText(p).catch(() => '')
  async function loadFiles() {
    ;[story, journal] = await Promise.all([read(STORY_PATH), read(JOURNAL_PATH)])
  }
  $effect(() => {
    untrack(() => loadFiles().then(scrollDown))
  })
  const turns = $derived(parseStory(story))
  // Sessions: the current one open, older ones folded (with the summary from the solo note).
  const groups = $derived(groupSessions(turns, store?.game.sessionEnds ?? []))
  let openSessions = $state<number[]>([])
  const sessionSummary = $derived.by(() => {
    const out = new Map<number, { title: string; text: string }>()
    for (const m of soloText.matchAll(/^## Какво се случи \(Сесия (\d+)(?:\s*·\s*([^)]*))?\)\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
      out.set(Number(m[1]), { title: (m[2] ?? '').trim(), text: cleanText(m[3]).replace(/\n+/g, ' ').slice(0, 260) })
    }
    return out
  })
  let findOpen = $state(false)
  let findQ = $state('')
  const found = $derived.by(() => {
    const q = findQ.trim().toLowerCase()
    if (q.length < 2) return []
    return turns.filter((t) => t.dm.toLowerCase().includes(q) || t.player.toLowerCase().includes(q))
  })
  const options = $derived(turns.length ? extractOptions(turns.at(-1)!.dm) : [])

  function html(md: string) {
    const raw = renderer.render(stripStateBlocks(md), { resolve: (t) => vault.resolve(t, STORY_PATH), titleOf: (p) => vault.notes.get(p)?.title ?? p })
    return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button'] })
  }

  let feed: HTMLElement | undefined = $state()
  let atBottom = $state(true)
  async function scrollDown() {
    await tick()
    feed?.scrollTo({ top: feed.scrollHeight })
  }
  function onFeedScroll() {
    if (feed) atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80
  }

  // ---------- Note previews when pointing at a link in the story ----------
  let peek = $state<{ path: string; x: number; y: number } | null>(null)
  let peekTimer: ReturnType<typeof setTimeout> | undefined
  function onFeedOver(e: PointerEvent) {
    const a = (e.target as HTMLElement).closest?.('a.internal, a.embed-card') as HTMLAnchorElement | null
    clearTimeout(peekTimer)
    if (!a) {
      peekTimer = setTimeout(() => (peek = null), 150)
      return
    }
    const m = /#\/n\/([^:]+?)(?:::.*)?$/.exec(a.getAttribute('href') ?? '')
    if (!m) return
    const path = decodeURIComponent(m[1])
    if (!vault.notes.has(path)) return
    const r = a.getBoundingClientRect()
    peekTimer = setTimeout(() => (peek = { path, x: Math.min(r.left, innerWidth - 340), y: r.bottom + 6 > innerHeight - 220 ? r.top - 226 : r.bottom + 6 }), 250)
  }
  const peekNote = $derived(peek ? vault.notes.get(peek.path) : null)
  /** Plain text of a note for the preview: no headings, callouts, tables, links or emphasis. */
  function plain(md: string): string {
    return cleanText(md)
      .replace(/^\s*#{1,6}\s+.*$/gm, '')
      .replace(/^\s*>\s?(\[![^\]]*\][+-]?\s*)?/gm, '')
      .replace(/^\s*\|.*\|\s*$/gm, '')
      .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]{1,3}/g, '')
      .replace(/^\s*[-*]\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
  }
  const peekText = $derived(peekNote ? plain(peekNote.body).slice(0, 320) : '')
  const peekImg = $derived(peekNote ? portraitOf(vault, peekNote.path) : undefined)

  // ---------- Composer ----------
  let action = $state('')
  let step = $state<'write' | 'wait'>('write')
  let reply = $state('')
  let err = $state('')
  let busy = $state(false)
  let includeSecrets = $state(true)

  // Notes sent with the turn: suggested from the scene, the action and the tokens; the player can untick or add.
  let suggested = $state<string[]>([])
  let manual = $state<string[]>([])
  let off = $state<string[]>([])
  $effect(() => {
    const text = (store ? sceneOf(store.game, solo) : '') + '\n' + action + '\n' + (store?.game.battle.tokens.map((t) => t.name).join(' ') ?? '')
    const t = setTimeout(() => (suggested = relevantNotes(vault, text, solo ? [solo.path] : [])), 300)
    return () => clearTimeout(t)
  })
  const partyNotes = $derived((store?.game.party ?? []).map((m) => m.note).filter((p): p is string => !!p))
  const listed = $derived([...new Set([...partyNotes, ...suggested, ...manual])].filter((p) => vault.notes.has(p)))
  const chosen = $derived(listed.filter((p) => !off.includes(p)))
  let q = $state('')
  const hits = $derived(q.trim().length > 1 ? vault.find(q, 6).filter((h) => !listed.includes(h.id)) : [])

  const diff = $derived(store && store.game.battle.tokens.some((t) => t.kind === 'foe' && t.hp > 0 && !t.hidden) ? difficulty(store.game, vault, levelProgress(store.game.hero).level) : null)
  // The adventure the map on the table comes from, and its room key.
  const adv = $derived.by(() => {
    const src = store ? mapSource(vault, store.game.battle.map) : null
    const note = src ? vault.notes.get(src.path) : undefined
    if (!src || !note) return null
    const areas = areasOf(note, src.at)
    return areas.length ? { note, areas } : null
  })
  const curArea = $derived(adv ? findArea(adv.areas, store?.game.area) : undefined)
  const adventure = $derived(
    adv
      ? {
          title: adv.note.title,
          areas: adv.areas.map((a) => `${a.id}. ${a.name}`).join(' · '),
          ...(curArea ? { area: { name: `${curArea.id}. ${curArea.name}`, text: areaText(adv.note, curArea) } } : {}),
        }
      : undefined,
  )
  function setArea(id: string) {
    if (!store) return
    if (id) store.game.area = id
    else delete store.game.area
    store.changed()
  }
  // Rumours from the adventure and the notes of this turn that the hero has not heard yet.
  const rumorPool = $derived.by(() => {
    const heard = store?.game.rumors ?? []
    const notes = [adv?.note, ...chosen.map((p) => vault.notes.get(p))].filter((n): n is NonNullable<typeof n> => !!n)
    const out: string[] = []
    for (const n of new Set(notes)) for (const r of rumorsIn(n)) if (!heard.some((h) => sameRumor(h.text, r.text)) && !out.some((o) => sameRumor(o, r.text))) out.push(r.text)
    return out.slice(0, 4)
  })
  function forgetRumor(i: number) {
    if (!store?.game.rumors) return
    store.game.rumors = store.game.rumors.filter((_, k) => k !== i)
    store.changed()
  }
  function forgetNpc(name: string) {
    if (!store?.game.npcs) return
    delete store.game.npcs[name]
    store.changed()
  }
  const refs = $derived(
    store
      ? [
          ...srdRefs(store.game, vault),
          ...(diff
            ? [{ title: 'Трудност на срещата (2024)', text: `Врагове на масата: ${diff.xp} XP, трудност ${diff.label}. Бюджет за групата (${diff.members}): ниска ${diff.low}, умерена ${diff.moderate}, висока ${diff.high} XP.` }]
            : [{ title: 'Бюджет за срещи (2024)', text: (() => { const d = difficulty(store.game, vault, levelProgress(store.game.hero).level); return `За групата (${d.members}): ниска ${d.low}, умерена ${d.moderate}, висока ${d.high} XP. Не прекалявай над високата без причина в историята.` })() }]),
        ]
      : [],
  )
  const maps = $derived(store ? mapChoices(store.game, vault).map(mapName) : [])
  const promptInput = $derived(
    store ? { game: store.game, solo, notes: chosen.map((p) => vault.notes.get(p)!), journalTail: journalTail(journal), action, includeSecrets, lastReply: lastReplyContext(turns), refs, maps, adventure, rumors: rumorPool } : null,
  )
  // Items, statblocks: link them to the vault's notes whenever something without a link appears.
  const linkSig = $derived(
    store
      ? JSON.stringify([store.game.hero.inventory.map((i) => [i.name, i.note]), store.game.battle.tokens.map((t) => [t.name, t.stat]), store.game.party.map((m) => [m.name, m.stat])])
      : '',
  )
  $effect(() => {
    if (!linkSig || !store) return
    untrack(() => {
      linkNotes(store!.game, vault)
      const after = JSON.stringify([store!.game.hero.inventory.map((i) => [i.name, i.note]), store!.game.battle.tokens.map((t) => [t.name, t.stat]), store!.game.party.map((m) => [m.name, m.stat])])
      if (after !== linkSig) store!.changed()
    })
  })
  const promptParts = $derived(promptInput ? buildPromptParts(promptInput) : null)
  const prompt = $derived(promptInput ? buildPrompt(promptInput) : '')

  // ---------- Direct line to Claude (API key in this browser) ----------
  let api = $state(loadSettings())
  let settingsOpen = $state(false)
  let manualMode = $state(false)
  const direct = $derived(!!api.key && !manualMode)
  let streaming = $state<{ player: string; text: string } | null>(null)
  let abort: AbortController | null = null
  let lastCost = $state<number | null>(null)
  let monthly = $state(spent())

  /** Text of the reply shown while it streams: without the ```игра block. */
  const streamShown = $derived(streaming ? stripStateBlocks(streaming.text.split(/```[ \t]*(игра|json)/i)[0]) : '')

  let retryMsg = $state('')
  // A big tumbling die for every roll, for a moment.
  let rollFx = $state(false)
  let rollFxTimer: ReturnType<typeof setTimeout> | undefined
  let rollSeen = rolls.tick
  $effect(() => {
    const t = rolls.tick
    if (t === rollSeen) return
    rollSeen = t
    rollFx = true
    clearTimeout(rollFxTimer)
    rollFxTimer = setTimeout(() => (rollFx = false), 3200)
  })
  async function sendToDm() {
    err = ''
    if (!action.trim()) {
      err = 'Напиши какво прави героят или избери опция.'
      return
    }
    if (!promptInput) return
    const parts = buildPromptParts(promptInput)
    abort = new AbortController()
    streaming = { player: action.trim(), text: '' }
    scrollDown()
    try {
      retryMsg = ''
      const r = await callClaudeWhole({
        key: api.key,
        model: api.model,
        system: parts.system,
        context: parts.context,
        user: parts.volatile,
        signal: abort.signal,
        onRetry: (n, why) => (retryMsg = `${why} Опит ${n}…`),
        onText: (t) => {
          if (streaming) streaming.text = t
          if (feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 200) scrollDown()
        },
      })
      let text = r.text
      let usd = cost(r.usage, api.model)
      // A missing or cut-off state block: ask once for the block alone, so the table still updates.
      const first = extractChanges(text)
      if (!first.changes && first.narrative.trim()) {
        try {
          const fix = await callClaude({
            key: api.key,
            model: api.model,
            system: parts.system,
            context: parts.context,
            user: parts.volatile,
            partial: text,
            followUp: 'Блокът ```игра в отговора ти липсва или е непълен. Изпрати само целия блок ```игра с промените от този ход, без друг текст.',
            maxTokens: 2000,
          })
          usd += cost(fix.usage, api.model)
          if (extractChanges(fix.text).changes) text = first.narrative + '\n\n' + fix.text
        } catch {
          // keep the story; the error below says the table was not updated
        }
      }
      addSpent(usd)
      lastCost = usd
      monthly = spent()
      reply = text
      const blockError = extractChanges(text).error
      if (r.stopReason === 'max_tokens') err = 'Отговорът остана отрязан и след продължението. Може да липсват промени по масата; помоли ДМ-а за по-кратък отговор.'
      await addReply()
      if (blockError) err = blockError + ' Можеш да оправиш HP и жетоните ръчно в разделите „Група“ и „Бой“.'
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') err = 'Спряно.'
      else err = e instanceof ApiError ? e.message : 'Грешка: ' + ((e as Error)?.message ?? e)
      if (e instanceof ApiError && e.kind === 'key') settingsOpen = true
    } finally {
      streaming = null
      abort = null
    }
  }

  /** In combat, the creature on turn when it is not the player's hero. */
  const othersTurn = $derived.by(() => {
    const b = store?.game.battle
    if (!b?.turn || !order.length) return null
    const t = b.tokens.find((k) => k.id === b.turn)
    return t && t.kind !== 'pc' ? t : null
  })
  function playOthers() {
    action = `(Без действие на ${h?.name ?? 'героя'}: изиграй ходовете на спътниците и враговете по инициативата, докато дойде ред на ${h?.name ?? 'героя'}.)`
    sendToDm()
  }

  async function copyPrompt() {
    err = ''
    if (!action.trim()) {
      err = 'Напиши какво прави героят или избери опция.'
      return
    }
    try {
      await navigator.clipboard.writeText(prompt)
      step = 'wait'
    } catch {
      err = 'Браузърът не позволи копиране. Отвори „Подканата“ отстрани и я копирай ръчно.'
    }
  }

  const parsed = $derived(reply.trim() ? extractChanges(reply) : null)
  const preview = $derived(parsed?.changes && store ? describe(store.game, parsed.changes) : [])

  // Undo of the last added reply: the table, story and journal as they were.
  let undo = $state<{ game: GameState; story: string; journal: string; player: string; solo: string } | null>(null)

  async function addReply() {
    if (!store || !parsed) return
    if (!parsed.narrative.trim()) {
      err = 'В отговора няма разказ. Постави целия отговор на Claude.'
      return
    }
    busy = true
    try {
      const before = { game: $state.snapshot(store.game) as GameState, story, journal, player: action.trim(), solo: soloText }
      const c = parsed.changes
      const summary = c ? describe(store.game, c).filter((l) => !/^(Запис в хрониката|Нова сцена|Място:|Хвърли:)/.test(l)) : []
      const loc = c?.location?.trim()
      const sceneTitle = loc && loc !== store.game.location ? loc : undefined
      if (c) {
        if (typeof c.map === 'string' && c.map) {
          const path = findMap(vault, c.map)
          if (path) c.map = path
          else {
            summary.push(`Няма карта „${c.map}“ в трезора`)
            delete c.map
          }
        }
        const mapBefore = store.game.battle.map
        applyChanges(store.game, c)
        if (store.game.battle.map !== mapBefore) manualMap = true
        summary.push(...linkNotes(store.game, vault))
        // Factions: the DM's names linked to the faction notes.
        for (const [name, f] of Object.entries(store.game.factions ?? {})) {
          if (f.path) continue
          const ref = findFaction(factions, name)
          if (ref) Object.assign(f, { path: ref.path, ...(ref.heading ? { heading: ref.heading } : {}) })
        }
        // Clues found: ticked in the solo note right away.
        if (c.clues?.length && solo) {
          const r = markClues(soloText, c.clues.filter((x) => typeof x === 'string'))
          if (r.marked.length) {
            await vault.save(solo.path, r.text)
            soloText = r.text
          }
        }
        store.changed()
        await store.flush()
      }
      // XP for foes defeated this turn (from their statblocks).
      const won = awardXp(store.game, vault)
      if (won.xp) {
        summary.push(`XP +${won.xp} (${won.names.join(', ')})`)
        store.changed()
        await store.flush()
      }
      if (c?.journal?.trim()) {
        const j = appendJournal(await read(JOURNAL_PATH), `**Ход:** ${action.trim()}\n\n${c.journal.trim()}`)
        await vault.save(JOURNAL_PATH, j)
        journal = j
      }
      for (const line of summary) {
        const k = toastKind(line)
        if (k) toasts.push(line, k)
      }
      const next = appendTurn(await read(STORY_PATH), { actor: store.game.hero.name, player: action.trim(), dm: parsed.narrative, scene: sceneTitle, events: summary })
      await vault.save(STORY_PATH, next.text)
      story = next.text
      undo = before
      lastRoll = null
      action = ''
      reply = ''
      manual = []
      off = []
      step = 'write'
      scrollDown()
    } catch (e) {
      err = 'Не се записа: ' + ((e as Error)?.message ?? e)
    } finally {
      busy = false
    }
  }

  async function undoLast() {
    if (!store || !undo) return
    busy = true
    try {
      store.game = undo.game
      store.changed()
      await store.flush()
      await vault.save(STORY_PATH, undo.story)
      await vault.save(JOURNAL_PATH, undo.journal)
      if (solo && undo.solo && undo.solo !== soloText) {
        await vault.save(solo.path, undo.solo)
        soloText = undo.solo
      }
      story = undo.story
      journal = undo.journal
      undo = null
    } finally {
      busy = false
    }
  }

  /** Undo the last reply and ask the DM again for the same move, optionally with a wish ("по-кратко"). */
  let regenNote = $state('')
  let regenOpen = $state(false)
  async function regenerate() {
    if (!undo || busy) return
    const player = undo.player
    await undoLast()
    action = player + (regenNote.trim() ? `\n\n(Бележка към ДМ-а за този отговор: ${regenNote.trim()})` : '')
    regenNote = ''
    regenOpen = false
    await sendToDm()
  }

  /** Editing the text of a turn in the story. */
  let editing = $state<{ n: number; dm: string } | null>(null)
  async function saveEdit() {
    if (!editing) return
    const next = replaceTurn(await read(STORY_PATH), editing.n, { dm: editing.dm })
    await vault.save(STORY_PATH, next)
    story = next
    editing = null
  }

  function pick(opt: string, i: number) {
    action = `${i + 1}. ${opt}`
    document.getElementById('act')?.focus()
  }

  function editScene(v: string) {
    if (!store) return
    store.game.scene = v
    store.changed()
  }

  // ---------- End of session ----------
  let soloText = $state('')
  async function loadSolo() {
    soloText = solo ? await read(solo.path) : ''
  }
  $effect(() => {
    untrack(() => loadSolo())
  })
  const sessionEntries = $derived(entriesSinceMark(journal))
  const sessionTurns = $derived((sessionEntries.match(/^### /gm) ?? []).length)
  const memoryWords = $derived.by(() => {
    const m = /^## Памет[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(soloText)
    return m ? m[1].trim().split(/\s+/).filter(Boolean).length : 0
  })
  const sessionPrompt = $derived(store && soloText ? buildSessionPrompt(soloText, journal, store.game) : '')
  let sessionReply = $state('')
  let sessionMsg = $state('')
  const sessionParsed = $derived(sessionReply.trim() ? extractSession(sessionReply) : null)
  const sessionPreview = $derived(sessionParsed?.update && soloText ? applySession(soloText, sessionParsed.update) : null)
  let summarizing = $state(false)
  async function summarizeDirect() {
    if (!sessionPrompt) return
    summarizing = true
    sessionMsg = ''
    try {
      const r = await callClaudeWhole({ key: api.key, model: api.model, system: 'Ти водиш дневника на соло кампания по D&D. Отговаряй на български.', user: sessionPrompt })
      addSpent(cost(r.usage, api.model))
      monthly = spent()
      sessionReply = r.text
    } catch (e) {
      sessionMsg = e instanceof ApiError ? e.message : 'Грешка: ' + ((e as Error)?.message ?? e)
    } finally {
      summarizing = false
    }
  }

  async function copySession() {
    try {
      await navigator.clipboard.writeText(sessionPrompt)
      sessionMsg = 'Копирано. Постави го в Claude, после отговора тук.'
    } catch {
      sessionMsg = 'Браузърът не позволи копиране.'
    }
  }
  async function applySessionUpdate() {
    if (!solo || !sessionParsed?.update) return
    busy = true
    try {
      await loadSolo()
      await backupNow(`Сесия ${sessionNumber(soloText)}`).catch(() => {})
      const fresh = applySession(soloText, sessionParsed.update)
      await vault.save(solo.path, fresh.text)
      const lastTurn = turns.at(-1)?.n
      if (store && lastTurn && !(store.game.sessionEnds ?? []).includes(lastTurn)) {
        store.game.sessionEnds = [...(store.game.sessionEnds ?? []), lastTurn]
        store.changed()
        await store.flush()
      }
      const j = markSessionEnd(await read(JOURNAL_PATH), sessionNumber(soloText))
      await vault.save(JOURNAL_PATH, j)
      journal = j
      soloText = fresh.text
      sessionMsg = 'Дневникът е обновен: ' + fresh.changed.join(', ') + '.'
      sessionReply = ''
    } catch (e) {
      sessionMsg = 'Не се записа: ' + ((e as Error)?.message ?? e)
    } finally {
      busy = false
    }
  }

  const h = $derived(store?.game.hero)

  // ---------- Dice ----------
  let lastRoll = $state<{ label: string; r: RollResult } | null>(null)
  let trayFormula = $state('d20')
  let trayMode = $state<Mode>(undefined)
  let trayErr = $state('')
  function addToAction(line: string) {
    action = action.trim() ? `${action.trim()}\n${line}` : line
  }
  function rollRequest() {
    const req = store?.game.roll
    if (!req) return
    try {
      const r = roll(req.formula, req.mode, undefined, isAttack(req.label))
      lastRoll = { label: req.label, r }
      rolls.add(req.label, r)
      addToAction(`${req.label}: ${r.text}`)
    } catch (e) {
      err = (e as Error).message
    }
  }
  /** Attack rolls can crit; checks, saves and initiative cannot. */
  const isAttack = (label: string) => /атак|attack|удар|изстрел/i.test(label) && !/щета|damage/i.test(label)
  /** A roll from the character sheet (skill, save, attack, damage). */
  function rollSheet(label: string, formula: string, mode: Mode) {
    try {
      const r = roll(formula, mode, undefined, isAttack(label))
      lastRoll = { label: label + (mode ? ' ' + modeLabel(mode) : ''), r }
      rolls.add(lastRoll.label, r)
      addToAction(`${label}${mode ? ' ' + modeLabel(mode) : ''}: ${r.text}`)
    } catch (e) {
      err = (e as Error).message
    }
  }
  function rollTray(formula = trayFormula, mode = trayMode) {
    trayErr = ''
    try {
      const r = roll(formula, mode, undefined, false)
      lastRoll = { label: formula + (mode ? ' ' + modeLabel(mode) : ''), r }
      rolls.add(lastRoll.label, r)
      addToAction(`Хвърлям ${formula}${mode ? ' ' + modeLabel(mode) : ''}: ${r.text}`)
    } catch (e) {
      trayErr = (e as Error).message
    }
  }

  // ---------- "So far…" recap when the game opens (from the DM memory, no API call) ----------
  let recapOpen = $state(true)
  const recap = $derived.by(() => {
    if (!store) return null
    const g = store.game
    const mem = /^## Памет[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(soloText)?.[1].trim() ?? ''
    const memLines = mem.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8)
    const open = g.quests.filter((q) => !q.done).map((q) => q.text)
    if (!memLines.length && !g.scene && !open.length) return null
    return { mem: memLines, scene: sceneOf(g, solo), objective: g.objective, open, party: g.party.map((m) => m.name) }
  })

  // ---------- Rules questions (cheap model, not part of the story) ----------
  let rulesQA = $state<{ q: string; a: string; src: string[]; busy: boolean }[]>([])
  async function askRule() {
    const q = action.trim()
    if (!q) {
      err = 'Напиши въпроса за правилото в полето, после натисни „Правило?“.'
      return
    }
    if (!api.key) {
      err = 'Въпросите за правила искат ключ за Claude (раздел „Още“ → „Настройки на ДМ“).'
      return
    }
    const p = buildRulesPrompt(vault, q)
    const item = { q, a: '', src: p.sources.map((n) => n.path), busy: true }
    rulesQA = [...rulesQA, item]
    action = ''
    scrollDown()
    try {
      const r = await callClaude({ key: api.key, model: RULES_MODEL, system: p.system, user: p.user, maxTokens: 700 })
      addSpent(cost(r.usage, RULES_MODEL))
      monthly = spent()
      rulesQA = rulesQA.map((x) => (x === item || (x.q === q && x.busy) ? { ...x, a: r.text.trim(), busy: false } : x))
    } catch (e) {
      rulesQA = rulesQA.map((x) => (x.q === q && x.busy ? { ...x, a: e instanceof ApiError ? e.message : 'Грешка: ' + ((e as Error)?.message ?? e), busy: false } : x))
    }
    scrollDown()
  }

  // ---------- Loot: defeated foes not searched yet ----------
  const lootable = $derived(store ? store.game.battle.tokens.filter((t) => t.kind === 'foe' && t.hp <= 0 && !t.looted) : [])
  const fightOver = $derived(store ? !store.game.battle.tokens.some((t) => t.kind === 'foe' && t.hp > 0 && !t.hidden) : false)
  function loot() {
    if (!store) return
    const parts = lootable.map((t) => {
      const cr = t.stat ? crOf(vault, t.stat) : null
      const gear = t.stat ? gearOf(vault, t.stat) : null
      return `${t.name}${t.stat ? ` (${mapName(t.stat)}${cr ? `, CR ${cr}` : ''}${gear ? `; носи: ${gear}` : ''})` : ''}`
    })
    for (const t of lootable) t.looted = true
    store.changed()
    const table = [...vault.notes.values()].find((n) => /^Таблици за магически предмети$/i.test(n.name))
    if (table && !manual.includes(table.path)) manual = [...manual, table.path]
    action = `(Претърсвам победените: ${parts.join('; ')}. Определи плячката по правилата от 2024: снаряжението от статблоковете, монети според CR, и рядко магически предмет по таблиците. Дай я с "gain" и "money".)`
  }

  // ---------- Travel ----------
  const tables = $derived(encounterTables(vault))
  let region = $state('')
  let season = $state<Season>('лято')
  let dest = $state('')
  $effect(() => {
    const g = store?.game
    if (!g || !tables) return
    untrack(() => {
      if (!region) region = regionFor(tables!, g.location)?.name ?? ''
      season = g.date ? seasonOf(g.date) : seasonOfMonth(`${g.scene} ${g.location}`) ?? season
      dest = g.travel?.dest ?? ''
    })
  })
  function startTravel() {
    if (!store) return
    store.game.travel = { on: true, day: 1, dest: dest.trim() }
    addLog(store.game, `Тръгва на път${dest.trim() ? ' към ' + dest.trim() : ''}`)
    store.changed()
  }
  function stopTravel() {
    if (!store?.game.travel) return
    store.game.travel.on = false
    addLog(store.game, 'Пътуването свърши')
    store.changed()
  }
  function newDay() {
    if (!store || !tables) return
    const g = store.game
    g.travel ??= { on: true, day: 1, dest: dest.trim() }
    const t = g.travel
    t.on = true
    const reg = tables.regions.find((r) => r.name === region)
    const d = travelDay(tables, reg, season)
    const food = g.hero.inventory.find((i) => /^rations?$|дажб/i.test(i.name))
    const fed = food && food.qty > 0
    if (food) changeItems(g, food.name, -1)
    const lines = [
      `(Пътуване${t.dest ? ' към ' + t.dest : ''}, ден ${t.day}${g.date ? ` (${dateText(addDays(g.date, 0))})` : ''}${reg ? `, ${reg.name}` : ''}, ${season}.`,
      d.weather ? `Време: ${d.weather}` : '',
      fed ? `${g.hero.name} изяжда една дажба (остават ${food!.qty}).` : `Няма дажби: ${g.hero.name} гладува днес.`,
      d.day.hit ? `Среща през деня (d20 = ${d.day.check}): ${d.day.text}` : `През деня без среща (d20 = ${d.day.check}).`,
      d.night.hit ? `Среща през нощта (d20 = ${d.night.check}): ${d.night.text}` : `През нощта без среща (d20 = ${d.night.check}).`,
      `Разкажи деня; ако има среща, постави враговете с "stat" и спри, когато трябва решение.)`,
    ]
    addLog(g, `Пътуване, ден ${t.day}`)
    t.day += 1
    if (g.date) g.date = addDays(g.date, 1)
    store.changed()
    action = lines.filter(Boolean).join(' ')
  }

  // ---------- Downtime ----------
  const dnote = $derived(downtimeNote(vault))
  let dtDays = $state(1)
  let dtKind = $state('')
  let dtWhat = $state('')
  function doDowntime() {
    if (!store) return
    const d = store.game.downtime
    if (dnote && !manual.includes(dnote.path)) manual = [...manual, dnote.path]
    action = `(Престой: ${dtDays} ${dtDays === 1 ? 'ден' : 'дни'}. ${dtKind ? `Обучение: ${dtKind}${dtWhat.trim() ? ' – ' + dtWhat.trim() : ''}.` : dtWhat.trim() || 'Почивам и се оглеждам.'} Имам ${d?.mop ?? 0} MoP${d?.training ? `, текущо обучение „${d.training.name}“ ${d.training.done}/${d.training.total} дни` : ''}. Следвай „Система за Downtime“ и обнови "downtime" и парите.)`
  }

  // ---------- Backups of the save, one per session ----------
  const BACKUP_DIR = '0. DM/Соло/Копия/'
  let backups = $state<string[]>([])
  async function loadBackups() {
    const files = await vault.source.list().catch(() => [])
    backups = files.map((f) => f.path).filter((p) => p.startsWith(BACKUP_DIR) && p.endsWith('.json')).sort().reverse()
  }
  $effect(() => {
    untrack(() => loadBackups())
  })
  async function backupNow(label: string) {
    if (!store) return
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
    await vault.source.writeText(`${BACKUP_DIR}игра – ${label} – ${stamp}.json`, serializeGame(store.game))
    await loadBackups()
  }
  let restoreAsk = $state<string | null>(null)
  async function restoreBackup(path: string) {
    if (!store) return
    if (restoreAsk !== path) {
      restoreAsk = path
      return
    }
    restoreAsk = null
    await backupNow('преди връщане')
    store.game = parseGame(await vault.source.readText(path))
    store.changed()
    await store.flush()
    sessionMsg = 'Играта е върната към копието: ' + path.slice(BACKUP_DIR.length)
  }

  // ---------- Spell templates on the map ----------
  let mapTool = $state<'move' | 'area'>('move')
  let tpl = $state<{ shape: AreaShape; size: number; label: string; self: boolean } | null>(null)
  function startTemplate(name: string, notePath: string | undefined) {
    const body = notePath ? vault.notes.get(notePath)?.body ?? '' : ''
    const a = spellArea(body)
    if (!a) {
      err = `В бележката на ${name} няма зона (кълбо, конус, куб, линия).`
      return
    }
    tpl = { ...a, label: name, self: /\*\*Range:\*\*\s*Self/i.test(body) }
    mapTool = 'area'
    drawer = false
  }
  function placed(a: Area) {
    if (!store) return
    const g = store.game
    const ft = g.battle.map ? g.calib[g.battle.map]?.ft ?? 5 : 5
    const hit = tokensInArea(a, g.battle.tokens.filter((t) => t.hp > 0 && !(tpl?.self && t.kind === 'pc')), ft)
    addToAction(`(Шаблон ${tpl?.label ?? ''}: ${hit.length ? 'засегнати ' + hit.map((t) => t.name).join(', ') : 'никой не е вътре'}.)`)
    tpl = null
    mapTool = 'move'
  }

  // ---------- Fog revealed around the hero ----------
  const heroPos = $derived.by(() => {
    const t = store?.game.battle.tokens.find((k) => k.kind === 'pc')
    return t ? `${t.x},${t.y},${store!.game.battle.map}` : ''
  })
  $effect(() => {
    if (!heroPos || !store?.game.fogAuto) return
    untrack(() => {
      const g = store!.game
      const t = g.battle.tokens.find((k) => k.kind === 'pc')!
      if (!fogOf(g, g.battle.map).on) return
      const ft = g.battle.map ? g.calib[g.battle.map]?.ft ?? 5 : 5
      const r = Math.max(1, Math.round(g.fogAuto! / ft))
      fogRect(g, g.battle.map, 'r', t.x - r, t.y - r, t.x + t.size - 1 + r, t.y + t.size - 1 + r)
      store!.changed()
    })
  })
  function setFogAuto(v: number) {
    if (!store) return
    if (v > 0) store.game.fogAuto = v
    else delete store.game.fogAuto
    store.changed()
  }

  // ---------- Calendar, clues, factions ----------
  const factions = $derived(factionList(vault))
  const clues = $derived(parseClues(soloText))
  function setDate(month: number, day: number, year: number) {
    if (!store) return
    store.game.date = { year: Math.round(year) || 576, doy: toDoy(month, day) }
    store.changed()
  }
  let facQ = $state('')
  const facHits = $derived(facQ.trim().length > 1 ? factions.filter((f) => f.name.toLowerCase().includes(facQ.trim().toLowerCase()) && !store?.game.factions?.[f.name]).slice(0, 6) : [])
  function addFaction(f: { name: string; path: string; heading?: string }) {
    if (!store) return
    store.game.factions ??= {}
    store.game.factions[f.name] = { rep: 0, path: f.path, ...(f.heading ? { heading: f.heading } : {}) }
    facQ = ''
    store.changed()
  }
  function facRep(name: string, d: number) {
    const f = store?.game.factions?.[name]
    if (!f) return
    f.rep = Math.max(-3, Math.min(3, f.rep + d))
    store!.changed()
  }
  function dropFaction(name: string) {
    if (!store?.game.factions) return
    delete store.game.factions[name]
    store.changed()
  }

  // ---------- Portraits of companions (from their notes) ----------
  $effect(() => {
    const g = store?.game
    if (!g) return
    const sig = g.party.map((m) => m.id + (m.note ?? '') + (m.img ?? '')).join('|')
    if (!sig) return
    untrack(() => {
      let changed = false
      for (const m of g.party) {
        const img = m.img ?? portraitOf(vault, m.note)
        if (!img) continue
        if (!m.img) {
          m.img = img
          changed = true
        }
        const t = g.battle.tokens.find((k) => k.id === m.id)
        if (t && t.img !== img) {
          t.img = img
          changed = true
        }
      }
      if (changed) store!.changed()
    })
  })

  // ---------- A notice when there is XP for a new level ----------
  const levelReady = $derived(store ? levelProgress(store.game.hero) : null)
  let levelSeen = $state<number | null>(null)
  $effect(() => {
    const lp = levelReady
    if (!lp) return
    untrack(() => {
      if (lp.ready && levelSeen !== null && levelSeen < lp.xpLevel) toasts.push(`Ниво ${lp.xpLevel}! Вдигни го в D&D Beyond и внеси героя отново.`, 'level', 10000)
      levelSeen = lp.xpLevel
    })
  })

  // ---------- Keyboard ----------
  let helpOpen = $state(false)
  function onKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement
    const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
    if (e.key === 'Escape') {
      peek = null
      helpOpen = false
      if (drawer) drawer = false
      return
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || !store) return
    if (/^[1-9]$/.test(e.key) && options[Number(e.key) - 1] && step === 'write' && !streaming) {
      e.preventDefault()
      pick(options[Number(e.key) - 1], Number(e.key) - 1)
    } else if (e.key === ' ' && store.game.roll && lastRoll?.label !== store.game.roll.label && step === 'write' && !streaming) {
      e.preventDefault()
      rollRequest()
    } else if (e.key === 'm' || e.key === 'м') {
      manualMap = !showMap
      drawer = false
    } else if (e.key === '?') {
      helpOpen = !helpOpen
    } else if (e.key === '/') {
      e.preventDefault()
      findOpen = true
      tick().then(() => document.getElementById('find')?.focus())
    }
  }
  function onComposerKey(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.isComposing) return
    const send = prefs.enterSends ? !e.shiftKey && !e.ctrlKey && !e.metaKey : e.ctrlKey || e.metaKey
    if (!send) return
    e.preventDefault()
    if (direct) sendToDm()
    else copyPrompt()
  }

  // ---------- Right column ----------
  type Tab = 'journal' | 'party' | 'sheet' | 'combat' | 'more'
  let tab = $state<Tab>('journal')
  let mapRef: BattleMap | undefined = $state()
  let selected = $state<string | null>(null)
  let importing = $state(false)
  const order = $derived(store ? initiativeOrder(store.game) : [])
  /**
   * The map shows itself when it is needed: a fight (initiative or visible living foes), a spell template,
   * a new map from the DM. The button overrides that until the need changes.
   */
  const needMap = $derived(
    !!tpl ||
      prefs.mapMode === 'always' ||
      (prefs.mapMode === 'auto' && (order.length > 0 || !!store?.game.battle.tokens.some((t) => t.kind === 'foe' && t.hp > 0 && !t.hidden))),
  )
  let manualMap = $state<boolean | null>(null)
  $effect(() => {
    needMap
    untrack(() => (manualMap = null))
  })
  const showMap = $derived(manualMap ?? needMap)
  // A big map takes the whole width: the navigation menu folds away (☰ opens it).
  $effect(() => {
    app.focus = showMap
    return () => (app.focus = false)
  })
  /** With the map open, the panels slide over its right side. */
  let drawer = $state(false)
  function openTab(k: Tab) {
    if (showMap && tab === k && drawer) drawer = false
    else {
      tab = k
      drawer = true
    }
  }
  $effect(() => {
    if (!showMap) return
    untrack(() => setTimeout(() => mapRef?.fitView(), 60))
  })
  function centerOn(id: string) {
    const t = store?.game.battle.tokens.find((k) => k.id === id)
    if (t) mapRef?.centerOn(t)
  }
  function toggleQuest(i: number) {
    if (!store) return
    store.game.quests[i].done = !store.game.quests[i].done
    store.changed()
  }
  let newQuest = $state('')
  function addQuest(e: SubmitEvent) {
    e.preventDefault()
    if (!store || !newQuest.trim()) return
    store.game.quests.push({ text: newQuest.trim(), done: false })
    newQuest = ''
    store.changed()
  }
  function setObjective(v: string) {
    if (!store) return
    store.game.objective = v.trim()
    store.changed()
  }
</script>

<svelte:window onkeydown={onKey} />


{#if settingsOpen}
  <ApiSettings onclose={(saved) => { settingsOpen = false; if (saved) { api = loadSettings(); manualMode = false } }} />
{/if}
{#if importing && store}
  <DdbImport {store} onclose={() => (importing = false)} />
{/if}

{#if !store || store.status === 'loading'}
  <p class="center muted">Зареждам играта…</p>
{:else if store.status === 'new'}
  <p class="center">Още няма запис на игра. <a href="#/table">Започни от масата</a>.</p>
{:else}
  {@const g = store.game}
  <div class="play" class:withmap={showMap}>
    <!-- ===== Left: the story ===== -->
    <div class="main">
      <div class="feed" bind:this={feed} onscroll={onFeedScroll} onpointerover={onFeedOver} role="log" aria-label="Разказът">
        <div class="topbar">
          {#if showMap}<button class="menubtn" onclick={() => (app.menuOpen = !app.menuOpen)} aria-label="Меню" title="Меню">☰</button>{/if}
          <span class="where">{g.location || 'Соло игра'}</span>
          <button class="menubtn find" onclick={() => { findOpen = !findOpen; findQ = ''; if (findOpen) tick().then(() => document.getElementById('find')?.focus()) }} aria-label="Търси в разказа" title="Търси в разказа (/)">🔍</button>
          <button class="menubtn" onclick={() => (helpOpen = !helpOpen)} aria-label="Клавиши" title="Клавиши (?)">?</button>
          {#if h}<span class="hero">{h.name} · <b class:low={h.hp / h.maxHp <= 0.25}>{h.hp}/{h.maxHp} HP</b>{h.tempHp ? ` +${h.tempHp}` : ''} · AC {h.ac}{typeof h.xp === 'number' ? ` · ${h.xp} XP` : ''}</span>{/if}
        </div>
        {#if g.party.length}
          <div class="partybar" aria-label="Групата">
            <span class="lbl">Група</span>
            {#each g.party as m (m.id)}
              {@const pct = Math.max(0, Math.min(1, m.hp / Math.max(1, m.maxHp)))}
              <button class="pm" class:out={m.hp <= 0} onclick={() => { tab = 'party'; drawer = true; centerOn(m.id) }} title="{m.name}{m.role ? ', ' + m.role : ''}: {m.hp}/{m.maxHp} HP{m.cond ? ', ' + m.cond : ''}">
                <span class="pav"><Avatar img={m.img} text={m.name} size={26} /></span>
                <span class="pn">{m.name.split(' ')[0]}</span>
                <span class="ph"><i style="width:{pct * 100}%;background:{pct > 0.5 ? '#4fb07c' : pct > 0.25 ? '#e0b040' : '#d94a3d'}"></i></span>
              </button>
            {/each}
          </div>
        {/if}

        {#if recap && recapOpen}
          <div class="recap">
            <div class="rh"><span class="who">Досега…</span><button class="link" onclick={() => (recapOpen = false)}>скрий</button></div>
            {#if recap.mem.length}<ul>{#each recap.mem as l, i (i)}<li>{l.replace(/^[-*]\s*/, '')}</li>{/each}</ul>{/if}
            {#if recap.scene}<p><b>Сега:</b> {recap.scene}</p>{/if}
            {#if recap.objective}<p><b>Цел:</b> {recap.objective}</p>{/if}
            {#if recap.open.length}<p><b>Отворени куестове:</b> {recap.open.join(' · ')}</p>{/if}
            {#if recap.party.length}<p><b>С теб са:</b> {recap.party.join(', ')}</p>{/if}
          </div>
        {/if}


        {#if !turns.length}
          <div class="banner"><span>Сцената е заредена</span><h2>{g.location || 'Началото'}</h2><i></i></div>
          <div class="dm"><span class="who">Разказвач</span><p>{sceneOf(g, solo) || 'Опиши сцената в раздела „Още“ или просто напиши първия си ход.'}</p></div>
        {/if}

        {#snippet turnView(t: (typeof turns)[number])}
          {#if t.scene}<div class="banner"><span>Сцената е заредена</span><h2>{t.scene}</h2><i></i></div>{/if}
          <div class="you"><span class="who">{t.actor || h?.name}</span>{t.player}</div>
          {#if editing?.n === t.n}
            <div class="dm edit">
              <span class="who">Разказвач · редакция</span>
              <textarea rows="10" bind:value={editing.dm} aria-label="Текстът на хода"></textarea>
              <div class="row"><button class="btn primary" onclick={saveEdit}>Запази</button><button class="btn" onclick={() => (editing = null)}>Откажи</button><span class="muted small">Сменя само текста в разказа. Масата не се пипа.</span></div>
            </div>
          {:else}
            <div class="dm"><span class="who">Разказвач</span><button class="ed" onclick={() => (editing = { n: t.n, dm: t.dm })} title="Поправи текста" aria-label="Поправи текста на хода">✎</button><div class="prose">{@html html(t.dm)}</div></div>
          {/if}
          {#if t.events.length}
            <ul class="events">{#each t.events as e, i (i)}<li><span aria-hidden="true">✦</span> {e}</li>{/each}</ul>
          {/if}
        {/snippet}

        {#if findOpen}
          <div class="findbar">
            <input id="find" bind:value={findQ} placeholder="Търси в разказа: име, място, дума…" aria-label="Търси в разказа" />
            <span class="muted small">{findQ.trim().length > 1 ? `${found.length} хода` : ''}</span>
            <button class="link" onclick={() => { findOpen = false; findQ = '' }}>затвори</button>
          </div>
        {/if}

        {#if findOpen && findQ.trim().length > 1}
          {#each found as t (t.n)}<p class="small muted">Ход {t.n} · {t.when}</p>{@render turnView(t)}{:else}<p class="muted">Нищо не намерих.</p>{/each}
        {:else}
          {#each groups as grp, gi (grp.n)}
            {@const last = gi === groups.length - 1}
            {@const sum = sessionSummary.get(grp.n)}
            {#if !last && !openSessions.includes(grp.n)}
              <button class="sess" onclick={() => (openSessions = [...openSessions, grp.n])}>
                <span class="sh">Сесия {grp.n}{sum?.title ? ' · ' + sum.title : ''} <span class="muted">· {grp.day} · {grp.turns.length} хода</span></span>
                {#if sum?.text}<span class="ss">{sum.text}</span>{/if}
                <span class="link small">покажи ▾</span>
              </button>
            {:else}
              {#if groups.length > 1}
                <div class="sessline"><span>Сесия {grp.n}{sum?.title ? ' · ' + sum.title : ''} · {grp.day}</span>{#if !last}<button class="link small" onclick={() => (openSessions = openSessions.filter((x) => x !== grp.n))}>сгъни ▴</button>{/if}</div>
              {/if}
              {#each grp.turns as t (t.n)}{@render turnView(t)}{/each}
            {/if}
          {/each}
        {/if}

        {#if streaming}
          <div class="you"><span class="who">{h?.name}</span>{streaming.player}</div>
          <div class="dm live"><span class="who">Разказвач</span><div class="prose">{#if streamShown.trim()}{@html html(streamShown)}{:else}<p class="muted">Разказвачът мисли…</p>{/if}</div></div>
        {/if}

        {#each rulesQA as r, i (i)}
          <div class="rule">
            <div class="rh"><span class="who">Правило</span><button class="link" onclick={() => (rulesQA = rulesQA.filter((_, k) => k !== i))}>скрий</button></div>
            <p class="rq">{r.q}</p>
            {#if r.busy}<p class="muted">Търся в правилата…</p>{:else}<div class="prose">{@html html(r.a)}</div>{/if}
            {#if r.src.length}<p class="small muted">От: {#each r.src as p, k (p)}{k ? ', ' : ''}<a href={noteHref(p)}>{vault.notes.get(p)?.title ?? p}</a>{/each}</p>{/if}
          </div>
        {/each}

        {#if !streaming && step === 'write' && g.roll}
          <div class="rollcard" class:done={lastRoll?.label === g.roll.label}>
            <div>
              <span class="who">Хвърли</span>
              <b>{g.roll.label}</b> <span class="muted">{g.roll.formula} {modeLabel(g.roll.mode)}</span>
            </div>
            {#if lastRoll?.label === g.roll.label}
              <div class="res" class:crit={lastRoll.r.crit} class:fum={lastRoll.r.fumble}><DiceShow total={lastRoll.r.total} crit={lastRoll.r.crit} fumble={lastRoll.r.fumble} /><span>{lastRoll.r.text.replace(/^\d+ /, '')}</span></div>
            {:else}
              <button class="btn primary" onclick={rollRequest} title="Space">🎲 Хвърли</button>
            {/if}
          </div>
          <p class="hint">Или хвърли в D&D Beyond и напиши резултата в хода си.</p>
        {/if}

        {#if options.length && step === 'write' && !streaming}
          <div class="opts" aria-label="Опции">
            {#each options as o, i (i)}<button onclick={() => pick(o, i)}><b>{i + 1}</b> {o}</button>{/each}
          </div>
        {/if}
        {#if undo && !streaming}
          <p class="undo">
            {#if direct}<button class="link" onclick={() => (regenOpen = !regenOpen)} disabled={busy}>Друг отговор</button> · {/if}<button class="link" onclick={undoLast} disabled={busy}>Отмени последния ход</button> (връща масата, разказа и хрониката)
          </p>
          {#if regenOpen}
            <div class="regen">
              <input bind:value={regenNote} placeholder="по желание: по-кратко, повече диалог, без бой…" aria-label="Какво да е различно" onkeydown={(e) => e.key === 'Enter' && regenerate()} />
              <button class="btn primary" onclick={regenerate} disabled={busy}>Нов отговор</button>
            </div>
          {/if}
        {/if}
        {#if !atBottom}
          <button class="tobottom" class:live={!!streaming} onclick={scrollDown}>{streaming ? '↓ ново' : '↓ към края'}</button>
        {/if}
      </div>

      {#if rollFx && prefs.dice}
        {#key rolls.tick}
          {@const r = rolls.list[0]}
          <div class="rollfx" class:crit={r.crit} class:fum={r.fumble} role="status" aria-live="polite">
            <DiceShow total={r.nat ?? r.total} sides={r.sides} crit={r.crit} fumble={r.fumble} size={84} />
            <div><span class="rl">{r.label}</span><b>{r.total}</b><span class="rt">{r.text.replace(/^\d+ /, '')}</span></div>
          </div>
        {/key}
      {/if}
      <div class="composer">
        {#if streaming}
          <div class="row"><span class="small">{retryMsg || 'Разказвачът пише…'}</span><button class="btn" onclick={() => abort?.abort()}>Спри</button></div>
        {:else if step === 'write'}
          {#if othersTurn && direct}
            <div class="others">
              <span>На ход е <b>{othersTurn.name}</b>{othersTurn.kind === 'ally' ? ' (спътник)' : ''}.</span>
              <button class="btn" onclick={playOthers} disabled={busy}>ДМ изиграва ходовете до {h?.name}</button>
            </div>
          {/if}
          {#if lootable.length && fightOver}
            <div class="others loot">
              <span>Победени: <b>{lootable.map((t) => t.name).join(', ')}</b>.</span>
              <button class="btn" onclick={loot}>Претърси за плячка</button>
            </div>
          {/if}
          {#if order.length && store}
            <QuickBar {store} onroll={rollSheet} onuse={addToAction} onnote={(p) => { if (!manual.includes(p)) manual = [...manual, p] }} />
          {/if}
          <textarea id="act" rows="3" bind:value={action} placeholder="Какво прави {h?.name}? Например „Сплашвам Вериса да каже кой е Учителят“ или просто „2“." oninput={() => (err = '')} onkeydown={onComposerKey}></textarea>
          <div class="row">
            {#if direct}
              <button class="btn primary" onclick={sendToDm} disabled={busy}>Изпрати</button>
              <button class="btn" onclick={askRule} title="Кратък отговор за правило от SRD и правилата на масата. Не движи историята.">Правило?</button>
            {:else}
              <button class="btn primary" onclick={copyPrompt}>Копирай за ДМ</button>
              <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Claude ↗</a>
            {/if}
            <div class="tray" role="group" aria-label="Зарове">
              <button onclick={() => rollTray('d20', undefined)} title="d20">d20</button>
              <button onclick={() => rollTray('d20', 'adv')} title="d20 с предимство">d20↑</button>
              <button onclick={() => rollTray('d20', 'dis')} title="d20 с неизгода">d20↓</button>
              <input bind:value={trayFormula} aria-label="Формула на зара" placeholder="2d6+3" onkeydown={(e) => e.key === 'Enter' && rollTray(trayFormula, undefined)} />
              <button onclick={() => rollTray(trayFormula, undefined)} aria-label="Хвърли формулата">🎲</button>
            </div>
            {#if rolls.list.length}
              <details class="hist">
                <summary title="Последните хвърляния">{#key rolls.tick}<span class="lastroll" class:crit={rolls.list[0].crit} class:fum={rolls.list[0].fumble}>{rolls.list[0].total}</span>{/key} история</summary>
                <ol>{#each rolls.list as r, i (i)}<li class:crit={r.crit} class:fum={r.fumble}><b>{r.total}</b> {r.label} <span class="muted">{r.text.replace(/^\d+ /, '')} · {r.at}</span></li>{/each}</ol>
              </details>
            {/if}
            <span class="grow"></span>
            {#if direct}
              <span class="muted small">≈ {estimateTokens(prompt).toLocaleString('bg-BG')} ток.{promptParts && estimateTokens(promptParts.context) > 1000 ? ` (${Math.round((100 * estimateTokens(promptParts.context)) / Math.max(1, estimateTokens(prompt)))}% кеширани)` : ''}{lastCost !== null ? ` · ход ≈ $${lastCost.toFixed(3)}` : ''} · месец ≈ ${monthly.usd.toFixed(2)}</span>
            {:else if !api.key}
              <button class="btn connect" onclick={() => (settingsOpen = true)}>Свържи Claude директно</button>
            {:else}
              <button class="link small" onclick={() => (manualMode = false)}>директен ДМ</button>
            {/if}
          </div>
          {#if trayErr}<p class="err">{trayErr}</p>{/if}
        {:else}
          <p class="small"><b>Подканата е копирана.</b> Постави я в чата с Claude, после копирай целия му отговор и го постави тук:</p>
          <textarea rows="5" bind:value={reply} placeholder="Отговорът на ДМ-а, заедно с блока ```игра" oninput={() => (err = '')}></textarea>
          {#if parsed?.error}<p class="err">{parsed.error} Разказът пак ще се добави, но масата няма да се промени.</p>{/if}
          {#if preview.length}<p class="muted small">Ще се промени: {preview.join(' · ')}</p>{/if}
          <div class="row">
            <button class="btn primary" onclick={addReply} disabled={busy || !reply.trim()}>{busy ? 'Добавям…' : 'Добави отговора'}</button>
            <button class="btn" onclick={copyPrompt}>Копирай пак</button>
            <button class="btn" onclick={() => (step = 'write')}>Назад</button>
          </div>
        {/if}
        {#if err}<p class="err" role="alert">{err}</p>{/if}
      </div>
    </div>

    {#if peek && peekNote}
      <div class="peek" style="left:{peek.x}px;top:{peek.y}px" role="tooltip">
        {#if peekImg}<Avatar img={peekImg} text={peekNote.title} size={54} />{/if}
        <div><b>{peekNote.title}</b><p>{peekText}{peekText.length >= 320 ? '…' : ''}</p></div>
      </div>
    {/if}
    {#if helpOpen}
      <div class="help" role="dialog" aria-label="Клавиши">
        <b>Клавиши</b>
        <ul>
          <li><kbd>Enter</kbd> изпраща хода{prefs.enterSends ? ', ' : ''}{#if prefs.enterSends}<kbd>Shift</kbd>+<kbd>Enter</kbd> нов ред{:else} само с <kbd>Ctrl</kbd>{/if}</li>
          <li><kbd>1</kbd>–<kbd>9</kbd> избира опция</li>
          <li><kbd>Space</kbd> хвърля поискания зар</li>
          <li><kbd>M</kbd> карта · <kbd>/</kbd> търсене · <kbd>Esc</kbd> затваря · <kbd>?</kbd> тази помощ</li>
        </ul>
        <button class="link" onclick={() => (helpOpen = false)}>затвори</button>
      </div>
    {/if}

    <!-- ===== Right: map and panels ===== -->
    <aside class="side">
      <div class="maphead">
        <span class="mapname">{g.battle.map ? g.battle.map.split('/').pop()!.replace(/\.\w+$/, '') : 'Без карта'}</span>
        {#if order.length}<span class="round">Рунд {g.battle.round}</span>{/if}
        {#if adv}
          <select class="areasel" value={curArea?.id ?? ''} onchange={(e) => setArea(e.currentTarget.value)} aria-label="Зона на картата" title="Ключ на картата от „{adv.note.title}“">
            <option value="">Зона: —</option>
            {#each adv.areas as a (a.id)}<option value={a.id}>{a.id}. {a.name}</option>{/each}
          </select>
          <a class="icon" href={noteHref(adv.note.path, curArea ? `${curArea.id}. ${curArea.name}` : undefined)} title="Приключението: {adv.note.title}" aria-label="Приключението">📖</a>
        {/if}
        <span class="grow"></span>
        {#if showMap}<button class="icon" onclick={() => mapRef?.fitView()} title="Цялата карта" aria-label="Цялата карта">⤢</button>{/if}
        <a class="icon" href="#/table" title="Пълна маса: карти, мъгла, мрежа" aria-label="Пълна маса">⚙</a>
        <button class="icon maptoggle" onclick={() => { manualMap = !showMap; drawer = false }} aria-expanded={showMap} title={needMap ? 'Картата се отваря сама при бой и шаблони' : ''}>{showMap ? 'Скрий картата' : '🗺 Карта'}</button>
      </div>
      <div class="strip" class:empty={!order.length} aria-label="Ред на ходовете">
        {#if order.length}
          {#each order as t (t.id)}
            <button class="chip k-{t.kind}" class:cur={t.id === g.battle.turn} class:out={t.hp <= 0} onclick={() => { selected = t.id; centerOn(t.id) }} title="{t.name}: {t.hp}/{t.maxHp} HP">
              <span class="ini">{t.init}</span>{t.name.slice(0, 2)}
            </button>
          {/each}
        {/if}
      </div>
      <div class="map" class:off={!showMap}>
        {#if tpl}<div class="tplbar">Шаблон: <b>{tpl.label}</b>, {tpl.size} фута. Щракни в центъра (при конус и линия в началото) и влачи в посоката. <button class="link" onclick={() => { tpl = null; mapTool = 'move' }}>Откажи</button></div>{/if}
        <BattleMap bind:this={mapRef} {store} tool={mapTool} bind:selected areaShape={tpl?.shape ?? 'circle'} areaSize={tpl?.size ?? 20} areaLabel={tpl?.label ?? ''} onarea={placed} />
      </div>

      <div class="tabs" role="tablist">
        {#each [['journal', 'Дневник'], ['party', 'Група'], ['sheet', 'Лист'], ['combat', 'Бой'], ['more', 'Още']] as [k, label] (k)}
          <button role="tab" aria-selected={tab === k} class:on={tab === k && (!showMap || drawer)} onclick={() => openTab(k as Tab)}>{label}</button>
        {/each}
      </div>
      <div class="panel" class:open={drawer}>
        {#if showMap}<button class="drawerclose" onclick={() => (drawer = false)} aria-label="Затвори панела">✕</button>{/if}
        {#if tab === 'journal'}
          <section>
            <h3>Текуща цел</h3>
            <textarea rows="2" value={g.objective} placeholder="ДМ-ът я задава; можеш и сам" onchange={(e) => setObjective(e.currentTarget.value)} aria-label="Текуща цел"></textarea>
          </section>
          <section>
            <h3>Куестове</h3>
            <ul class="quests">
              {#each g.quests as q, i (i)}
                <li class:done={q.done}><label><input type="checkbox" checked={q.done} onchange={() => toggleQuest(i)} /> {q.text}</label></li>
              {:else}
                <li class="muted small">Още няма. ДМ-ът ги добавя, а можеш и ти.</li>
              {/each}
            </ul>
            <form onsubmit={addQuest}><input class="search" bind:value={newQuest} placeholder="+ нов куест" aria-label="Нов куест" /></form>
          </section>
          <section>
            <h3>Дата</h3>
            {#if g.date}
              {@const mo = moons(g.date)}
              {@const md = monthOf(g.date.doy)}
              <p class="small"><b>{dateText(g.date)}</b> · {seasonOf(g.date)}<br />Луна: {mo.luna} · Селене: {mo.celene}</p>
              <div class="tv">
                <select aria-label="Месец" value={md.i} onchange={(e) => setDate(+e.currentTarget.value, md.day, g.date!.year)}>{#each GH_MONTHS as m, i (m.name)}<option value={i}>{m.name}</option>{/each}</select>
                <span class="dd"><input type="number" min="1" max={GH_MONTHS[md.i].days} value={md.day} aria-label="Ден" onchange={(e) => setDate(md.i, +e.currentTarget.value, g.date!.year)} /><input type="number" value={g.date.year} aria-label="Година" onchange={(e) => setDate(md.i, md.day, +e.currentTarget.value)} /></span>
              </div>
            {:else}
              <p class="muted small">Няма дата. <button class="link" onclick={() => setDate(5, 1, 576)}>Започни от 1 Planting 576 CY</button>, или ДМ-ът ще я сложи.</p>
            {/if}
          </section>
          <section>
            <h3>Улики</h3>
            {#if clues.length}
              <ul class="quests">{#each clues.filter((c) => c.done) as c, i (i)}<li class="done"><span aria-hidden="true">✦</span> {c.text}</li>{:else}<li class="muted small">Още нищо открито.</li>{/each}</ul>
              <p class="muted small">Открити {clues.filter((c) => c.done).length} от {clues.length}. Неоткритите не се показват, за да не ги видиш преди време.</p>
            {:else}
              <p class="muted small">В соло дневника няма раздел „Тайни и улики“.</p>
            {/if}
          </section>
          <section>
            <h3>Репутация</h3>
            <ul class="fac">
              {#each Object.entries(g.factions ?? {}) as [name, f] (name)}
                <li title={f.why ?? ''}>
                  {#if f.path}<a href={noteHref(f.path, f.heading)}>{name}</a>{:else}<span>{name}</span>{/if}
                  <span class="rep" class:bad={f.rep < 0} class:good={f.rep > 0}>{f.rep > 0 ? '+' : ''}{f.rep}</span>
                  <button class="mini" onclick={() => facRep(name, -1)} aria-label="По-лоша репутация">−</button>
                  <button class="mini" onclick={() => facRep(name, 1)} aria-label="По-добра репутация">+</button>
                  <button class="mini" onclick={() => dropFaction(name)} aria-label="Махни {name}">✕</button>
                  {#if f.why}<p class="why">{f.why}</p>{/if}
                </li>
              {:else}
                <li class="muted small">Още никоя фракция не те познава.</li>
              {/each}
            </ul>
            <input class="search" bind:value={facQ} placeholder="+ фракция: Гилдия на крадците…" aria-label="Нова фракция" />
            {#each facHits as f (f.name)}<button class="hit" onclick={() => addFaction(f)}>{f.name}</button>{/each}
          </section>
          <section>
            <h3>Слухове</h3>
            {#if g.rumors?.length}
              <ul class="quests">{#each g.rumors as r, i (i)}<li><span aria-hidden="true">❝</span> {r.text} <button class="link small" onclick={() => forgetRumor(i)} aria-label="Махни слуха">✕</button></li>{/each}</ul>
            {:else}
              <p class="muted small">Още не си чул слухове. ДМ-ът ги пуска в разговорите от бележките на приключението{rumorPool.length ? ` (има ${rumorPool.length} за чуване тук)` : ''}.</p>
            {/if}
          </section>
          <section>
            <h3>Хроника</h3>
            {#if journal.trim()}<pre class="journal">{journalTail(journal, 3, 900).replace(/^### /gm, '— ').replace(/\*\*/g, '')}</pre>{:else}<p class="muted small">Празна.</p>{/if}
            <a class="small" href={noteHref(JOURNAL_PATH)}>Цялата хроника</a>
          </section>
        {:else if tab === 'party'}
          <HeroPanel {store} onimport={() => (importing = true)} onevent={addToAction} />
          <PartyPanel {store} oncenter={centerOn} />
          <section class="npcmem">
            <h3>Какво помнят NPC-тата</h3>
            {#each Object.entries(g.npcs ?? {}) as [name, m] (name)}
              {@const path = vault.resolve(name)}
              <div class="nm">
                <div class="nh">{#if path}<a href={noteHref(path)}>{name}</a>{:else}<b>{name}</b>{/if}{#if m.att}<span class="att">{m.att}</span>{/if}<button class="link small" onclick={() => forgetNpc(name)} aria-label="Забрави {name}">✕</button></div>
                {#if m.notes.length}<ul>{#each m.notes as n, i (i)}<li>{n}</li>{/each}</ul>{/if}
              </div>
            {:else}
              <p class="muted small">ДМ-ът записва тук какво мислят и помнят важните NPC-та за {h?.name}: обещания, услуги, обиди.</p>
            {/each}
          </section>
        {:else if tab === 'sheet'}
          <SheetPanel {store} onroll={rollSheet} onuse={(t) => addToAction(t)} onnote={(p) => { if (!manual.includes(p)) manual = [...manual, p] }} ontemplate={startTemplate} />
        {:else if tab === 'combat'}
          {#if diff}
            <div class="diff d-{diff.label}" title="Бюджет за {diff.members}: ниска {diff.low}, умерена {diff.moderate}, висока {diff.high} XP">
              {#if diff.xp}Трудност: <b>{diff.label}</b> · враговете {diff.xp} XP · висока = {diff.high}{:else}Трудност: неизвестна (враговете нямат статблок) · висока = {diff.high} XP{/if}
            </div>
          {/if}
          <InitiativePanel {store} oncenter={centerOn} />
          <TokenList {store} bind:selected oncenter={(t) => centerOn(t.id)} spawnCell={() => mapRef?.visibleCenterCell() ?? [0, 0]} />
          <section>
            <h3>Мъгла около героя</h3>
            <label class="small">Разкривай около {h?.name} на
              <select value={g.fogAuto ?? 0} onchange={(e) => setFogAuto(+e.currentTarget.value)}>
                <option value={0}>изключено</option><option value={15}>15 фута</option><option value={30}>30 фута</option><option value={60}>60 фута (тъмно зрение)</option><option value={120}>120 фута</option>
              </select>
            </label>
            <p class="muted small">Работи, когато мъглата на картата е включена (⚙ Пълна маса → Мъгла).</p>
          </section>
        {:else}
          <section>
            <h3>Сцена</h3>
            <textarea rows="3" value={sceneOf(g, solo)} onchange={(e) => editScene(e.currentTarget.value)} aria-label="Сцена"></textarea>
          </section>
          <section>
            <h3>Бележки към хода</h3>
            <ul class="notes">
              {#each listed as p (p)}
                <li>
                  <label><input type="checkbox" checked={!off.includes(p)} onchange={(e) => (off = e.currentTarget.checked ? off.filter((x) => x !== p) : [...off, p])} /> {vault.notes.get(p)?.title}</label>
                  <a href={noteHref(p)}>виж</a>
                </li>
              {:else}
                <li class="muted small">Няма разпознати бележки.</li>
              {/each}
            </ul>
            <input class="search" type="search" bind:value={q} placeholder="+ добави: Нулб, Иселда…" aria-label="Добави бележка" />
            {#if hits.length}<ul class="hits">{#each hits as x (x.id)}<li><button onclick={() => { manual = [...manual, x.id]; q = '' }}>{x.title}</button></li>{/each}</ul>{/if}
            <label class="chk"><input type="checkbox" bind:checked={includeSecrets} /> Изпращай тайните на ДМ-а</label>
            <details><summary>Подканата ({prompt.length.toLocaleString('bg-BG')} знака)</summary><textarea class="mono" rows="10" readonly value={prompt}></textarea></details>
          </section>
          <section>
            <h3>Път</h3>
            {#if tables}
              <div class="tv">
                <label>Регион <select bind:value={region}><option value="">(без срещи)</option>{#each tables.regions as r (r.name)}<option value={r.name}>{r.name}</option>{/each}</select></label>
                <label>Сезон <select bind:value={season}>{#each SEASONS as x (x)}<option value={x}>{x}</option>{/each}</select></label>
              </div>
              {#if g.travel?.on}
                <p class="small">На път{g.travel.dest ? ' към ' + g.travel.dest : ''}, ден {g.travel.day}. Дажби: {h?.inventory.find((i) => /^rations?$|дажб/i.test(i.name))?.qty ?? 0}.</p>
                <div class="row"><button class="btn primary" onclick={newDay}>Нов ден на пътя</button><button class="btn" onclick={stopTravel}>Пристигнах</button></div>
              {:else}
                <div class="row"><input bind:value={dest} placeholder="Накъде: Нулб…" aria-label="Цел на пътуването" /><button class="btn" onclick={startTravel}>Тръгни</button></div>
              {/if}
              <p class="muted small">„Нов ден“ тегли времето и по една проверка за среща денем и нощем (d20, 16+) от <a href={noteHref(tables.path)}>Регионални срещи</a>, изяжда една дажба и пише хода за ДМ-а.</p>
            {:else}
              <p class="muted small">Няма бележка „Регионални срещи“ в трезора.</p>
            {/if}
          </section>
          <section>
            <h3>Престой</h3>
            {#if g.downtime}<p class="small">MoP: <b>{g.downtime.mop}</b> · свободни дни: {g.downtime.days}{#if g.downtime.training} · обучение „{g.downtime.training.name}“ {g.downtime.training.done}/{g.downtime.training.total}{/if}</p>{/if}
            <div class="tv">
              <label>Дни <input type="number" min="1" bind:value={dtDays} /></label>
              <label>Обучение <select bind:value={dtKind}><option value="">(почивка, работа…)</option>{#each dnote?.kinds ?? [] as k (k)}<option value={k}>{k}</option>{/each}</select></label>
            </div>
            <div class="row"><input bind:value={dtWhat} placeholder="какво точно: дворфски език, Sentinel…" aria-label="Какво" /><button class="btn" onclick={doDowntime}>Подготви хода</button></div>
            {#if dnote}<p class="muted small">По <a href={noteHref(dnote.path)}>Система за Downtime</a>.</p>{/if}
          </section>
          <section>
            <h3>Копия на играта</h3>
            <p class="muted small">При „Обнови дневника“ в края на сесия се пази копие в „{BACKUP_DIR}“.</p>
            <div class="row"><button class="btn" onclick={() => backupNow('ръчно').then(() => (sessionMsg = 'Копието е записано.'))}>Запази копие сега</button><a class="btn" href="#/book">Хрониката като книга</a></div>
            {#if backups.length}
              <ul class="bk">{#each backups.slice(0, 8) as p (p)}<li><span>{p.slice(BACKUP_DIR.length).replace(/\.json$/, '')}</span><button class="link" onclick={() => restoreBackup(p)}>{restoreAsk === p ? 'Сигурен ли си? Натисни пак' : 'върни'}</button></li>{/each}</ul>
            {/if}
          </section>
          <section>
            <h3>Край на сесията</h3>
            {#if !solo}
              <p class="muted small">Няма соло дневник.</p>
            {:else}
              <p class="small">{sessionEntries ? `Ходове от тази сесия: ${(sessionEntries.match(/^### /gm) ?? []).length}.` : 'Още няма ходове в тази сесия.'}</p>
              <p class="muted small">{memoryWords ? `Паметта на ДМ-а: ${memoryWords} думи. Тя отива при ДМ-а с всеки ход и се обновява при обобщение.` : 'Паметта на ДМ-а още е празна. Първото обобщение на сесия я създава в соло дневника.'}</p>
              {#if sessionTurns >= 15}<p class="warn small">Много ходове без обобщение. Обобщи сесията, за да опресниш паметта и да поевтинее ходът.</p>{/if}
              {#if direct}
                <button class="btn" onclick={summarizeDirect} disabled={!sessionEntries || summarizing}>{summarizing ? 'Claude обобщава…' : 'Обобщи сесията'}</button>
              {:else}
                <button class="btn" onclick={copySession} disabled={!sessionEntries}>Копирай подкана за обобщение</button>
              {/if}
              <textarea rows="3" bind:value={sessionReply} placeholder="Отговорът с блока ```соло" aria-label="Отговор за обобщението"></textarea>
              {#if sessionParsed?.error}<p class="err">{sessionParsed.error}</p>{/if}
              {#if sessionPreview}
                <p class="small">Ще се обнови: {sessionPreview.changed.join(', ')}</p>
                <button class="btn primary" onclick={applySessionUpdate} disabled={busy}>Обнови дневника</button>
              {/if}
              {#if sessionMsg}<p class="ok small">{sessionMsg}</p>{/if}
              <p class="muted small"><a href={noteHref(solo.path)}>{solo.title}</a> · <a href={noteHref(STORY_PATH)}>Разказ</a> · <a href={noteHref(JOURNAL_PATH)}>Хроника</a></p>
            {/if}
          </section>
          <section>
            <h3>Разказвачът</h3>
            <div class="row">
              <button class="btn" onclick={() => (settingsOpen = true)}>Настройки на ДМ</button>
              {#if api.key}<button class="btn" onclick={() => (manualMode = !manualMode)}>{manualMode ? 'Директен режим' : 'Ръчен режим (копиране)'}</button>{/if}
            </div>
          </section>
        {/if}
      </div>
    </aside>
  </div>
{/if}

<style>
  .center { text-align: center; margin-top: 80px; }
  .play { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) minmax(360px, 30%); }
  .play.withmap { grid-template-columns: minmax(340px, 34%) minmax(0, 1fr); }
  .play.withmap .feed { padding-inline: 16px; }
  .play.withmap .composer { padding-inline: 16px; }
  .main { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; }
  .feed { overflow-y: auto; padding: 14px clamp(14px, 3vw, 36px) 12px; display: flex; flex-direction: column; gap: 14px; }
  .feed > * { width: 100%; max-width: var(--read-width, 780px); margin-inline: auto; }
  .topbar { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .where { font: 700 14px var(--sans); color: var(--gold); letter-spacing: .03em; }
  .hero { font-size: 14px; color: var(--ink-2); }
  .hero b { color: #8fd6a8; }
  .hero b.low { color: #f0806a; }
  .more { align-self: center; width: auto; }
  .dm { position: relative; }
  .ed { position: absolute; top: 8px; right: 10px; background: none; border: 0; color: var(--ink-3); opacity: 0; cursor: pointer; font-size: 15px; }
  .dm:hover .ed, .ed:focus { opacity: 1; }
  .dm.edit textarea { width: 100%; background: var(--bg); color: var(--ink); border: 1px solid var(--line); border-radius: 8px; padding: 8px; font: 15px/1.5 var(--sans); margin: 6px 0; }
  .regen { display: flex; gap: 6px; }
  .regen input { flex: 1; min-height: 36px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; color: var(--ink); }
  .tplbar { position: absolute; z-index: 5; left: 8px; right: 8px; top: 8px; background: #181c30ee; border: 1px solid #4a5aa0; border-radius: 8px; padding: 6px 10px; font-size: 13px; }
  .diff { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line); font-size: 13px; margin-bottom: 8px; }
  .diff.d-умерена { border-color: #8a7a30; }
  .diff.d-висока { border-color: #b0602a; background: #2a1a10; }
  .diff.d-смъртоносна { border-color: #c0392b; background: #2a1010; }
  .dd { display: flex; gap: 4px; }
  .dd input { width: 50%; }
  .fac { list-style: none; margin: 0 0 6px; padding: 0; display: grid; gap: 4px; }
  .fac li { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-size: 14px; }
  .fac li > a, .fac li > span:first-child { flex: 1; min-width: 0; }
  .fac .why { width: 100%; margin: 0; font-size: 12px; color: var(--ink-3); font-style: italic; }
  .rep { font-weight: 700; min-width: 22px; text-align: center; }
  .rep.bad { color: #f0a08a; }
  .rep.good { color: #8fd6a8; }
  .mini { min-width: 24px; height: 24px; border-radius: 6px; background: var(--bg-3); border: 1px solid var(--line); color: var(--ink); font-size: 13px; }
  .hit { display: block; width: 100%; text-align: left; background: var(--bg-3); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; margin-top: 3px; font-size: 13px; }
  .recap, .rule { border: 1px solid #3c4a6a; background: #141a26; border-radius: 12px; padding: 10px 14px; display: grid; gap: 4px; font-size: 14px; }
  .rule { border-color: #4a5aa0; }
  .rule .prose { color: var(--ink); font: 15px/1.55 var(--sans); }
  .rule .prose :global(p) { margin: 0 0 .5em; }
  section .row input { flex: 1; min-width: 0; min-height: 36px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; color: var(--ink); }
  .recap ul { margin: 0; padding-left: 18px; }
  .recap p, .rule p { margin: 0; }
  .rh { display: flex; justify-content: space-between; align-items: center; }
  .rq { font-style: italic; color: var(--ink-2); }
  .loot { border-color: #6b5426; background: #241d10; }
  .tv { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
  .tv label { display: grid; gap: 2px; font-size: 12px; color: var(--ink-3); }
  .tv select, .tv input { min-height: 32px; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; color: var(--ink); padding: 0 6px; }
  .bk { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 4px; font-size: 13px; }
  .bk li { display: flex; justify-content: space-between; gap: 8px; }
  .others { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; margin-bottom: 8px; padding: 6px 10px; border: 1px solid #2f5a42; border-radius: 8px; background: #16241c; font-size: 14px; }
  .partybar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: -6px; }
  .partybar .lbl { font: 700 11px var(--sans); color: var(--ink-3); letter-spacing: .08em; text-transform: uppercase; margin-right: 2px; }
  .pm { display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto; column-gap: 6px; align-items: center; background: var(--bg-2); border: 1px solid #2f5a42; border-radius: 999px; padding: 3px 10px 3px 3px; }
  .pm.out { opacity: .5; }
  .pav { grid-row: 1 / 3; display: grid; }
  .pn { font-size: 13px; font-weight: 600; }
  .ph { width: 54px; height: 4px; background: #2b1d1d; border-radius: 2px; overflow: hidden; }
  .ph i { display: block; height: 100%; }
  .banner { text-align: center; margin: 10px auto 2px; }
  .banner span { font: 700 12px var(--sans); color: var(--ink-3); letter-spacing: .14em; text-transform: uppercase; }
  .banner h2 { font: 700 clamp(24px, 3.2vw, 34px)/1.1 var(--sc); color: var(--gold); margin: 4px 0 6px; }
  .banner i { display: block; width: 160px; height: 1px; margin: 0 auto; background: linear-gradient(90deg, transparent, var(--gold), transparent); }
  .who { display: block; font: 700 11px var(--sans); color: var(--ink-3); letter-spacing: .08em; text-transform: uppercase; margin-bottom: 4px; }
  .feed > .you { align-self: flex-end; width: auto; max-width: min(560px, 90%); margin-right: max(0px, calc((100% - 780px) / 2)); background: #1f2b3e; border: 1px solid #34507a; color: #e6eefb; border-radius: 12px 12px 4px 12px; padding: 9px 14px; white-space: pre-wrap; font-size: 15px; }
  .you .who { color: #9fb8de; }
  .dm { background: #1c1912; border: 1px solid #4a3d24; border-left: 3px solid var(--gold); border-radius: 4px 12px 12px 12px; padding: 12px 18px; }
  .dm .who { color: #b8955a; }
  .dm .prose { color: #eadfc8; font-size: var(--read-size, 17px); }
  .dm .prose :global(p:first-child) { margin-top: 0; }
  .dm .prose :global(p:last-child) { margin-bottom: 0; }
  .dm .prose :global(strong) { color: #f3e3bd; }
  .dm .prose :global(em) { color: #d9c9a6; }
  .dm .prose :global(a.internal) { color: var(--gold); border-color: var(--gold); }
  .dm .prose :global(li::marker) { color: var(--gold); }
  .dm .prose :global(blockquote) { border-color: #6b5426; color: #cdbd9a; }
  .dm.live { border-style: dashed; }
  .events { list-style: none; margin: -4px auto 0; padding: 0; display: grid; gap: 3px; justify-items: center; }
  .events li { font-size: 13px; color: #d7c38f; background: #221d12; border: 1px solid #3f3420; border-radius: 999px; padding: 3px 12px; }
  .events span { color: var(--gold); }
  .rollcard { display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #20180f; border: 1px solid var(--ember); border-radius: 12px; padding: 12px 16px; }
  .rollcard b { font: 700 18px var(--sc); color: var(--ink); }
  .rollcard .who { color: var(--ember); }
  .res { display: grid; justify-items: end; }
  .res span { font-size: 12px; color: var(--ink-2); }
  .hint { font-size: 12px; color: var(--ink-3); margin: -8px 0 0; text-align: right; }
  .opts { display: flex; flex-wrap: wrap; gap: 8px; }
  .opts button { background: var(--bg-2); border: 1px solid #6b5426; color: var(--ink); border-radius: 999px; padding: 8px 14px; text-align: left; min-height: 40px; }
  .opts button:hover { border-color: var(--gold); }
  .opts b { color: var(--gold); margin-right: 4px; }
  .undo { font-size: 13px; color: var(--ink-3); margin: 0; }
  .link { background: none; border: 0; color: var(--gold); text-decoration: underline; padding: 0; }
  .composer { border-top: 1px solid var(--line); background: var(--bg-2); padding: 10px clamp(14px, 3vw, 36px); display: grid; gap: 8px; }
  .composer > * { width: 100%; max-width: var(--read-width, 780px); margin-inline: auto; }
  textarea, .search { width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 9px 12px; font: 16px/1.45 var(--sans); color: var(--ink); resize: vertical; }
  .search { min-height: 36px; padding: 0 10px; }
  .mono { font: 12px/1.4 ui-monospace, monospace; margin-top: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .row a.btn { display: inline-flex; align-items: center; text-decoration: none; color: var(--ink); }
  .grow { flex: 1; }
  .tray { display: flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .tray button { min-height: 38px; padding: 0 9px; background: var(--bg-3); border: 0; border-right: 1px solid var(--line); font-size: 14px; }
  .tray button:hover { color: var(--gold); }
  .tray input { width: 74px; background: var(--bg); border: 0; border-right: 1px solid var(--line); padding: 0 8px; font-size: 14px; }
  .tray button:last-child { border-right: 0; }
  .connect { border-color: #6b5426; color: var(--gold); }
  .small { font-size: 13px; margin: 0; }
  .err { color: #f0a08a; margin: 0; font-size: 14px; }
  .ok { color: #8fd6a8; }

  .side { position: relative; border-left: 1px solid var(--line); background: var(--bg-2); display: grid; grid-template-rows: auto auto auto minmax(0, 1fr); min-height: 0; }
  .play.withmap .side { grid-template-rows: auto auto minmax(0, 1fr) auto; }
  .map.off { display: none; }
  .play.withmap .tabs { border-top: 1px solid var(--line); border-bottom: 0; }
  .play.withmap .panel { display: none; position: absolute; z-index: 6; right: 0; bottom: 41px; top: 49px; width: min(420px, 92%); background: var(--bg-2); border-left: 1px solid var(--line); border-top: 1px solid var(--line); box-shadow: -12px 0 30px rgba(0, 0, 0, .45); }
  .play.withmap .panel.open { display: grid; }
  .drawerclose { position: sticky; top: 0; justify-self: end; margin-bottom: -30px; z-index: 1; background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; width: 30px; height: 30px; color: var(--ink-2); }
  .maptoggle { color: var(--gold); border-color: #6b5426; }
  .menubtn { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; width: 30px; height: 30px; color: var(--ink-2); margin-right: 4px; }
  .tabs button { padding: 0 2px; font-size: 14px; white-space: nowrap; }
  .maphead { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .mapname { font: 700 15px var(--sc); color: var(--gold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .round { font-size: 13px; color: var(--ink-2); }
  .icon { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; min-width: 32px; height: 32px; display: inline-grid; place-items: center; color: var(--ink-2); text-decoration: none; padding: 0 8px; }
  .strip.empty { display: block; padding: 0; border: 0; }
  .strip { display: flex; gap: 6px; padding: 6px 12px; overflow-x: auto; border-bottom: 1px solid var(--line); }
  .chip { position: relative; flex: none; width: 38px; height: 38px; border-radius: 50%; border: 2px solid transparent; color: #fff; font-weight: 700; font-size: 13px; }
  .chip.k-pc { background: #3d6fb0; } .chip.k-foe { background: #a83a30; } .chip.k-ally { background: #3c8a5f; } .chip.k-npc { background: #9a7c38; }
  .chip.cur { border-color: #fff; box-shadow: 0 0 0 3px var(--ember); }
  .chip.out { filter: grayscale(1) brightness(.6); }
  .chip .ini { position: absolute; top: -6px; right: -8px; background: #111; border: 1px solid var(--gold); color: var(--gold); border-radius: 9px; font-size: 10px; padding: 0 4px; }
  .map { min-height: 0; border-bottom: 1px solid var(--line); position: relative; }
  .tabs { display: flex; border-bottom: 1px solid var(--line); }
  .tabs button { flex: 1; min-height: 40px; background: none; border: 0; border-bottom: 2px solid transparent; color: var(--ink-2); font-weight: 600; }
  .tabs button.on { color: var(--gold); border-bottom-color: var(--gold); }
  .panel { overflow-y: auto; padding: 14px; display: grid; gap: 18px; align-content: start; min-height: 0; }
  h3 { font: 700 16px var(--sc); color: var(--gold); margin: 0 0 6px; }
  .panel section { display: grid; gap: 6px; }
  .quests, .notes, .hits { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .quests label, .notes label, .chk { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; }
  .quests li.done label { color: var(--ink-3); text-decoration: line-through; }
  .notes li { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; }
  .hits button { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; width: 100%; text-align: left; }
  .journal { white-space: pre-wrap; font: 14px/1.5 var(--serif); background: var(--bg); padding: 10px; border-radius: 8px; margin: 0; max-height: 260px; overflow: auto; }
  details summary { cursor: pointer; font-size: 13px; color: var(--ink-2); }

  @media (max-width: 1000px) {
    .play { grid-template-columns: 1fr; height: auto; }
    .main { grid-template-rows: auto auto; }
    .feed { overflow: visible; }
    .composer { position: sticky; bottom: 0; z-index: 5; }
    .side { border-left: 0; border-top: 1px solid var(--line); grid-template-rows: auto auto auto auto auto; }
    .play.withmap { grid-template-columns: 1fr; }
    .map { height: 60vh; }
    .play.withmap .side { grid-template-rows: auto auto auto auto auto; }
    .play.withmap .panel, .play.withmap .panel.open { display: grid; position: static; width: auto; box-shadow: none; border: 0; }
    .drawerclose { display: none; }
    .menubtn { display: none; }
    .panel { overflow: visible; }
  }
  .warn { color: #e0b040; }
  .areasel { max-width: 220px; min-height: 30px; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; color: var(--ink); font-size: 13px; }
  .npcmem { margin-top: 12px; }
  .npcmem .nm { border-bottom: 1px solid var(--line); padding: 6px 0; font-size: 14px; }
  .npcmem .nh { display: flex; gap: 8px; align-items: baseline; }
  .npcmem .att { color: var(--ink-3); font-size: 13px; font-style: italic; flex: 1; }
  .npcmem ul { margin: 4px 0 0; padding-left: 18px; color: var(--ink-2); font-size: 13px; }
  .main { position: relative; }
  .feed > .tobottom { position: sticky; z-index: 4; bottom: 8px; width: auto; align-self: center; margin-top: auto; background: var(--bg-3); border: 1px solid #6b5426; color: var(--gold); border-radius: 999px; padding: 6px 14px; box-shadow: 0 4px 14px rgba(0, 0, 0, .5); }
  .tobottom.live { background: #4a3a17; }
  .find { margin-left: 4px; }
  .findbar { display: flex; gap: 8px; align-items: center; position: sticky; top: 0; z-index: 3; background: var(--bg); padding: 4px 0; }
  .findbar input { flex: 1; min-height: 36px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; color: var(--ink); }
  .sess { display: grid; gap: 4px; text-align: left; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; color: var(--ink); }
  .sess:hover { border-color: #6b5426; }
  .sh { font: 700 15px var(--sc); color: var(--gold); }
  .ss { font-size: 14px; color: var(--ink-2); }
  .sessline { display: flex; justify-content: space-between; align-items: center; font: 600 12px var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); border-bottom: 1px solid var(--line); padding-bottom: 4px; }
  .peek { position: fixed; z-index: 50; width: 330px; display: flex; gap: 10px; background: #1d1a14; border: 1px solid #6b5426; border-radius: 10px; padding: 10px 12px; box-shadow: 0 10px 30px rgba(0, 0, 0, .55); pointer-events: none; }
  .peek b { font: 700 15px var(--sc); color: var(--gold); }
  .peek p { margin: 4px 0 0; font-size: 13px; line-height: 1.45; color: var(--ink-2); }
  .help { position: fixed; z-index: 55; left: 50%; top: 20%; transform: translateX(-50%); background: var(--bg-2); border: 1px solid #6b5426; border-radius: 12px; padding: 14px 18px; box-shadow: 0 12px 40px rgba(0, 0, 0, .6); }
  .help ul { margin: 8px 0; padding-left: 18px; display: grid; gap: 4px; }
  kbd { background: var(--bg-3); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; font-size: 12px; }
  .hist { position: relative; font-size: 13px; }
  .hist summary { list-style: none; display: flex; align-items: center; gap: 6px; color: var(--ink-2); cursor: pointer; }
  .rollfx { position: absolute; z-index: 7; left: 50%; top: 34%; transform: translateX(-50%); display: flex; gap: 14px; align-items: center; background: #1d1a14f2; border: 1px solid #6b5426; border-radius: 14px; padding: 12px 18px; box-shadow: 0 12px 34px rgba(0, 0, 0, .6); pointer-events: none; animation: fxin .25s ease-out, fxout .4s ease-in 2.8s forwards; max-width: min(480px, 92%); }
  .rollfx div { display: grid; gap: 2px; }
  .rollfx .rl { font-size: 13px; color: var(--ink-2); }
  .rollfx b { font: 700 30px var(--sc); color: var(--gold); line-height: 1; }
  .rollfx .rt { font-size: 12px; color: var(--ink-3); }
  .rollfx.crit { border-color: #8fe3a8; } .rollfx.crit b { color: #8fe3a8; }
  .rollfx.fum { border-color: #f0806a; } .rollfx.fum b { color: #f0806a; }
  @keyframes fxin { from { opacity: 0; transform: translate(-50%, 12px); } to { opacity: 1; transform: translate(-50%, 0); } }
  @keyframes fxout { to { opacity: 0; } }
  .lastroll { display: inline-grid; place-items: center; min-width: 30px; height: 30px; border-radius: 7px; border: 1px solid var(--gold); color: var(--gold); font: 700 16px var(--sc); animation: pop .4s ease-out; }
  .lastroll.crit { border-color: #8fe3a8; color: #8fe3a8; } .lastroll.fum { border-color: #f0806a; color: #f0806a; }
  .hist ol { position: absolute; bottom: 38px; left: 0; z-index: 8; width: 340px; max-height: 320px; overflow: auto; margin: 0; padding: 8px 10px 8px 28px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, .5); display: grid; gap: 3px; }
  .hist li b { color: var(--gold); margin-right: 4px; }
  .hist li.crit b { color: #8fe3a8; } .hist li.fum b { color: #f0806a; }
  .res { align-items: center; }
  @keyframes pop { from { transform: scale(1.5); } to { transform: none; } }
</style>

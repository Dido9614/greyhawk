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
  import { findMap, linkNotes, mapChoices, mapName, srdRefs } from '../lib/game/srd'
  import { crOf, downtimeNote, encounterTables, gearOf, regionFor, seasonOfMonth, SEASONS, travelDay, type Season } from '../lib/game/travel'
  import { buildRulesPrompt, RULES_MODEL } from '../lib/claude/rules'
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
  let shown = $state(30)
  const visible = $derived(turns.slice(-shown))
  const options = $derived(turns.length ? extractOptions(turns.at(-1)!.dm) : [])

  function html(md: string) {
    const raw = renderer.render(stripStateBlocks(md), { resolve: (t) => vault.resolve(t, STORY_PATH), titleOf: (p) => vault.notes.get(p)?.title ?? p })
    return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button'] })
  }

  let feed: HTMLElement | undefined = $state()
  async function scrollDown() {
    await tick()
    feed?.scrollTo({ top: feed.scrollHeight })
  }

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

  const refs = $derived(store ? srdRefs(store.game, vault) : [])
  const maps = $derived(store ? mapChoices(store.game, vault).map(mapName) : [])
  const promptInput = $derived(
    store ? { game: store.game, solo, notes: chosen.map((p) => vault.notes.get(p)!), journalTail: journalTail(journal), action, includeSecrets, lastReply: lastReplyContext(turns), refs, maps } : null,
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
      const r = await callClaudeWhole({
        key: api.key,
        model: api.model,
        system: parts.system,
        user: parts.user,
        signal: abort.signal,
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
            user: parts.user,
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
  let undo = $state<{ game: GameState; story: string; journal: string } | null>(null)

  async function addReply() {
    if (!store || !parsed) return
    if (!parsed.narrative.trim()) {
      err = 'В отговора няма разказ. Постави целия отговор на Claude.'
      return
    }
    busy = true
    try {
      const before = { game: $state.snapshot(store.game) as GameState, story, journal }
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
        applyChanges(store.game, c)
        summary.push(...linkNotes(store.game, vault))
        store.changed()
        await store.flush()
      }
      if (c?.journal?.trim()) {
        const j = appendJournal(await read(JOURNAL_PATH), `**Ход:** ${action.trim()}\n\n${c.journal.trim()}`)
        await vault.save(JOURNAL_PATH, j)
        journal = j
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
      story = undo.story
      journal = undo.journal
      undo = null
    } finally {
      busy = false
    }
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
      season = seasonOfMonth(`${g.scene} ${g.location}`) ?? season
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
    const t = (g.travel ??= { on: true, day: 1, dest: dest.trim() })
    t.on = true
    const reg = tables.regions.find((r) => r.name === region)
    const d = travelDay(tables, reg, season)
    const food = g.hero.inventory.find((i) => /^rations?$|дажб/i.test(i.name))
    const fed = food && food.qty > 0
    if (food) changeItems(g, food.name, -1)
    const lines = [
      `(Пътуване${t.dest ? ' към ' + t.dest : ''}, ден ${t.day}${reg ? `, ${reg.name}` : ''}, ${season}.`,
      d.weather ? `Време: ${d.weather}` : '',
      fed ? `${g.hero.name} изяжда една дажба (остават ${food!.qty}).` : `Няма дажби: ${g.hero.name} гладува днес.`,
      d.day.hit ? `Среща през деня (d20 = ${d.day.check}): ${d.day.text}` : `През деня без среща (d20 = ${d.day.check}).`,
      d.night.hit ? `Среща през нощта (d20 = ${d.night.check}): ${d.night.text}` : `През нощта без среща (d20 = ${d.night.check}).`,
      `Разкажи деня; ако има среща, постави враговете с "stat" и спри, когато трябва решение.)`,
    ]
    addLog(g, `Пътуване, ден ${t.day}`)
    t.day += 1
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

  // ---------- Right column ----------
  type Tab = 'journal' | 'party' | 'sheet' | 'combat' | 'more'
  let tab = $state<Tab>('journal')
  let mapRef: BattleMap | undefined = $state()
  let selected = $state<string | null>(null)
  let importing = $state(false)
  let showMap = $state(true)
  const order = $derived(store ? initiativeOrder(store.game) : [])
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
  <div class="play">
    <!-- ===== Left: the story ===== -->
    <div class="main">
      <div class="feed" bind:this={feed}>
        <div class="topbar">
          <span class="where">{g.location || 'Соло игра'}</span>
          {#if h}<span class="hero">{h.name} · <b class:low={h.hp / h.maxHp <= 0.25}>{h.hp}/{h.maxHp} HP</b>{h.tempHp ? ` +${h.tempHp}` : ''} · AC {h.ac}{typeof h.xp === 'number' ? ` · ${h.xp} XP` : ''}</span>{/if}
        </div>
        {#if g.party.length}
          <div class="partybar" aria-label="Групата">
            <span class="lbl">Група</span>
            {#each g.party as m (m.id)}
              {@const pct = Math.max(0, Math.min(1, m.hp / Math.max(1, m.maxHp)))}
              <button class="pm" class:out={m.hp <= 0} onclick={() => { tab = 'party'; centerOn(m.id) }} title="{m.name}{m.role ? ', ' + m.role : ''}: {m.hp}/{m.maxHp} HP{m.cond ? ', ' + m.cond : ''}">
                <span class="pav">{m.name.slice(0, 2)}</span>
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

        {#if turns.length > shown}<button class="btn more" onclick={() => (shown += 30)}>Покажи по-ранни ходове ({turns.length - shown})</button>{/if}

        {#if !turns.length}
          <div class="banner"><span>Сцената е заредена</span><h2>{g.location || 'Началото'}</h2><i></i></div>
          <div class="dm"><span class="who">Разказвач</span><p>{sceneOf(g, solo) || 'Опиши сцената в раздела „Още“ или просто напиши първия си ход.'}</p></div>
        {/if}

        {#each visible as t (t.n)}
          {#if t.scene}<div class="banner"><span>Сцената е заредена</span><h2>{t.scene}</h2><i></i></div>{/if}
          <div class="you"><span class="who">{t.actor || h?.name}</span>{t.player}</div>
          <div class="dm"><span class="who">Разказвач</span><div class="prose">{@html html(t.dm)}</div></div>
          {#if t.events.length}
            <ul class="events">{#each t.events as e, i (i)}<li><span aria-hidden="true">✦</span> {e}</li>{/each}</ul>
          {/if}
        {/each}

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
              <div class="res" class:crit={lastRoll.r.crit} class:fum={lastRoll.r.fumble}><strong>{lastRoll.r.total}</strong><span>{lastRoll.r.text.replace(/^\d+ /, '')}</span></div>
            {:else}
              <button class="btn primary" onclick={rollRequest}>🎲 Хвърли</button>
            {/if}
          </div>
          <p class="hint">Или хвърли в D&D Beyond и напиши резултата в хода си.</p>
        {/if}

        {#if options.length && step === 'write' && !streaming}
          <div class="opts" aria-label="Опции">
            {#each options as o, i (i)}<button onclick={() => pick(o, i)}><b>{i + 1}</b> {o}</button>{/each}
          </div>
        {/if}
        {#if undo && !streaming}<p class="undo"><button class="link" onclick={undoLast} disabled={busy}>Отмени последния ход</button> (връща масата, разказа и хрониката)</p>{/if}
      </div>

      <div class="composer">
        {#if streaming}
          <div class="row"><span class="small">Разказвачът пише…</span><button class="btn" onclick={() => abort?.abort()}>Спри</button></div>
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
          <textarea id="act" rows="3" bind:value={action} placeholder="Какво прави {h?.name}? Например „Сплашвам Вериса да каже кой е Учителят“ или просто „2“." oninput={() => (err = '')} onkeydown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (direct ? sendToDm() : copyPrompt())}></textarea>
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
            <span class="grow"></span>
            {#if direct}
              <span class="muted small">≈ {estimateTokens(prompt).toLocaleString('bg-BG')} ток.{lastCost !== null ? ` · ход ≈ $${lastCost.toFixed(3)}` : ''} · месец ≈ ${monthly.usd.toFixed(2)}</span>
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

    <!-- ===== Right: map and panels ===== -->
    <aside class="side">
      <div class="maphead">
        <span class="mapname">{g.battle.map ? g.battle.map.split('/').pop()!.replace(/\.\w+$/, '') : 'Без карта'}</span>
        {#if order.length}<span class="round">Рунд {g.battle.round}</span>{/if}
        <span class="grow"></span>
        <button class="icon" onclick={() => mapRef?.fitView()} title="Цялата карта" aria-label="Цялата карта">⤢</button>
        <a class="icon" href="#/table" title="Пълна маса: карти, мъгла, мрежа" aria-label="Пълна маса">⚙</a>
        <button class="icon mobile-only" onclick={() => (showMap = !showMap)} aria-expanded={showMap}>{showMap ? 'Скрий' : 'Карта'}</button>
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
      <div class="map" class:hidden={!showMap}>
        <BattleMap bind:this={mapRef} {store} tool="move" bind:selected areaShape="circle" areaSize={20} />
      </div>

      <div class="tabs" role="tablist">
        {#each [['journal', 'Дневник'], ['party', 'Група'], ['sheet', 'Лист'], ['combat', 'Бой'], ['more', 'Още']] as [k, label] (k)}
          <button role="tab" aria-selected={tab === k} class:on={tab === k} onclick={() => (tab = k as Tab)}>{label}</button>
        {/each}
      </div>
      <div class="panel">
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
            <h3>Хроника</h3>
            {#if journal.trim()}<pre class="journal">{journalTail(journal, 3, 900).replace(/^### /gm, '— ').replace(/\*\*/g, '')}</pre>{:else}<p class="muted small">Празна.</p>{/if}
            <a class="small" href={noteHref(JOURNAL_PATH)}>Цялата хроника</a>
          </section>
        {:else if tab === 'party'}
          <HeroPanel {store} onimport={() => (importing = true)} onevent={addToAction} />
          <PartyPanel {store} oncenter={centerOn} />
        {:else if tab === 'sheet'}
          <SheetPanel {store} onroll={rollSheet} onuse={(t) => addToAction(t)} onnote={(p) => { if (!manual.includes(p)) manual = [...manual, p] }} />
        {:else if tab === 'combat'}
          <InitiativePanel {store} oncenter={centerOn} />
          <TokenList {store} bind:selected oncenter={(t) => centerOn(t.id)} spawnCell={() => mapRef?.visibleCenterCell() ?? [0, 0]} />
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
  .play { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) minmax(360px, 34%); }
  .main { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; }
  .feed { overflow-y: auto; padding: 14px clamp(14px, 3vw, 36px) 12px; display: flex; flex-direction: column; gap: 14px; }
  .feed > * { width: 100%; max-width: 780px; margin-inline: auto; }
  .topbar { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
  .where { font: 700 14px var(--sans); color: var(--gold); letter-spacing: .03em; }
  .hero { font-size: 14px; color: var(--ink-2); }
  .hero b { color: #8fd6a8; }
  .hero b.low { color: #f0806a; }
  .more { align-self: center; width: auto; }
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
  .pav { grid-row: 1 / 3; width: 26px; height: 26px; border-radius: 50%; background: #3c8a5f; color: #fff; font-size: 11px; font-weight: 700; display: grid; place-items: center; }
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
  .dm .prose { color: #eadfc8; font-size: 17px; }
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
  .res strong { font: 700 34px var(--sc); color: var(--gold); line-height: 1; }
  .res span { font-size: 12px; color: var(--ink-2); }
  .res.crit strong { color: #8fe3a8; }
  .res.fum strong { color: #f0806a; }
  .hint { font-size: 12px; color: var(--ink-3); margin: -8px 0 0; text-align: right; }
  .opts { display: flex; flex-wrap: wrap; gap: 8px; }
  .opts button { background: var(--bg-2); border: 1px solid #6b5426; color: var(--ink); border-radius: 999px; padding: 8px 14px; text-align: left; min-height: 40px; }
  .opts button:hover { border-color: var(--gold); }
  .opts b { color: var(--gold); margin-right: 4px; }
  .undo { font-size: 13px; color: var(--ink-3); margin: 0; }
  .link { background: none; border: 0; color: var(--gold); text-decoration: underline; padding: 0; }
  .composer { border-top: 1px solid var(--line); background: var(--bg-2); padding: 10px clamp(14px, 3vw, 36px); display: grid; gap: 8px; }
  .composer > * { width: 100%; max-width: 780px; margin-inline: auto; }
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

  .side { border-left: 1px solid var(--line); background: var(--bg-2); display: grid; grid-template-rows: auto auto minmax(220px, 46%) auto minmax(0, 1fr); min-height: 0; }
  .maphead { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .mapname { font: 700 15px var(--sc); color: var(--gold); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .round { font-size: 13px; color: var(--ink-2); }
  .icon { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; min-width: 32px; height: 32px; display: inline-grid; place-items: center; color: var(--ink-2); text-decoration: none; padding: 0 8px; }
  .mobile-only { display: none; }
  .strip.empty { display: block; padding: 0; border: 0; }
  .strip { display: flex; gap: 6px; padding: 6px 12px; overflow-x: auto; border-bottom: 1px solid var(--line); }
  .chip { position: relative; flex: none; width: 38px; height: 38px; border-radius: 50%; border: 2px solid transparent; color: #fff; font-weight: 700; font-size: 13px; }
  .chip.k-pc { background: #3d6fb0; } .chip.k-foe { background: #a83a30; } .chip.k-ally { background: #3c8a5f; } .chip.k-npc { background: #9a7c38; }
  .chip.cur { border-color: #fff; box-shadow: 0 0 0 3px var(--ember); }
  .chip.out { filter: grayscale(1) brightness(.6); }
  .chip .ini { position: absolute; top: -6px; right: -8px; background: #111; border: 1px solid var(--gold); color: var(--gold); border-radius: 9px; font-size: 10px; padding: 0 4px; }
  .map { min-height: 0; border-bottom: 1px solid var(--line); }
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
    .map { height: 55vh; }
    .map.hidden { display: none; }
    .mobile-only { display: inline-grid; }
    .panel { overflow: visible; }
  }
  .warn { color: #e0b040; }
</style>

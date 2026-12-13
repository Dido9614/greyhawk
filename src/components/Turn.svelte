<script lang="ts">
  import DOMPurify from 'dompurify'
  import { tick, untrack } from 'svelte'
  import { app } from '../lib/app.svelte'
  import { appendJournal, applyChanges, describe, extractChanges } from '../lib/claude/apply'
  import { addSpent, ApiError, callClaude, callClaudeWhole, cost, loadSettings, spent } from '../lib/claude/api'
  import { buildPrompt, buildPromptParts, estimateTokens, JOURNAL_PATH, journalTail, relevantNotes, sceneOf, soloNote } from '../lib/claude/prompt'
  import ApiSettings from './ApiSettings.svelte'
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
    const raw = renderer.render(md, { resolve: (t) => vault.resolve(t, STORY_PATH), titleOf: (p) => vault.notes.get(p)?.title ?? p })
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
  const listed = $derived([...new Set([...suggested, ...manual])].filter((p) => vault.notes.has(p)))
  const chosen = $derived(listed.filter((p) => !off.includes(p)))
  let q = $state('')
  const hits = $derived(q.trim().length > 1 ? vault.find(q, 6).filter((h) => !listed.includes(h.id)) : [])

  const promptInput = $derived(
    store ? { game: store.game, solo, notes: chosen.map((p) => vault.notes.get(p)!), journalTail: journalTail(journal), action, includeSecrets, lastReply: lastReplyContext(turns) } : null,
  )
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
  const streamShown = $derived(streaming ? streaming.text.split(/```[ \t]*игра/)[0] : '')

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
      const usd = cost(r.usage, api.model)
      addSpent(usd)
      lastCost = usd
      monthly = spent()
      reply = r.text
      if (r.stopReason === 'max_tokens') err = 'Отговорът остана отрязан и след продължението. Може да липсват промени по масата; помоли ДМ-а за по-кратък отговор.'
      await addReply()
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') err = 'Спряно.'
      else err = e instanceof ApiError ? e.message : 'Грешка: ' + ((e as Error)?.message ?? e)
      if (e instanceof ApiError && e.kind === 'key') settingsOpen = true
    } finally {
      streaming = null
      abort = null
    }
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
      const summary = c ? describe(store.game, c).filter((l) => !l.startsWith('Запис в хрониката') && !l.startsWith('Нова сцена')) : []
      if (c) {
        applyChanges(store.game, c)
        store.changed()
        await store.flush()
      }
      if (c?.journal?.trim()) {
        const j = appendJournal(await read(JOURNAL_PATH), `**Ход:** ${action.trim()}\n\n${c.journal.trim()}`)
        await vault.save(JOURNAL_PATH, j)
        journal = j
      }
      const dm = parsed.narrative + (summary.length ? `\n\n*Промени на масата:* ${summary.join(' · ')}` : '')
      const next = appendTurn(await read(STORY_PATH), { actor: store.game.hero.name, player: action.trim(), dm })
      await vault.save(STORY_PATH, next.text)
      story = next.text
      undo = before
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
</script>

{#if settingsOpen}
  <ApiSettings onclose={(saved) => { settingsOpen = false; if (saved) { api = loadSettings(); manualMode = false } }} />
{/if}

{#if !store || store.status === 'loading'}
  <p class="center muted">Зареждам играта…</p>
{:else if store.status === 'new'}
  <p class="center">Още няма запис на игра. <a href="#/table">Започни от масата</a>.</p>
{:else}
  <div class="play">
    <div class="main">
      <div class="feed" bind:this={feed}>
        <header class="top">
          <h1>Игра</h1>
          {#if h}<span class="hero">{h.name} · {h.hp}/{h.maxHp} HP{h.tempHp ? ` +${h.tempHp}` : ''} · AC {h.ac}{h.conditions.length ? ' · ' + h.conditions.join(', ') : ''}</span>{/if}
        </header>

        {#if turns.length > shown}<button class="btn more" onclick={() => (shown += 30)}>Покажи по-ранни ходове ({turns.length - shown})</button>{/if}

        {#if !turns.length}
          <div class="dm intro">
            <p class="who">Сцената</p>
            <p>{sceneOf(store.game, solo) || 'Опиши сцената отстрани или напиши първия си ход.'}</p>
            <p class="muted">Напиши долу какво прави {h?.name}, натисни „Копирай за ДМ“ и постави текста в нов чат с Claude.</p>
          </div>
        {/if}

        {#each visible as t (t.n)}
          <div class="you"><span class="who">{t.actor || h?.name}</span>{t.player}</div>
          <div class="dm prose">
            {@html html(t.dm)}
          </div>
        {/each}

        {#if streaming}
          <div class="you"><span class="who">{h?.name}</span>{streaming.player}</div>
          <div class="dm prose live">
            {#if streamShown.trim()}{@html html(streamShown)}{:else}<p class="muted">ДМ-ът мисли…</p>{/if}
          </div>
        {/if}

        {#if options.length && step === 'write' && !streaming}
          <div class="opts" aria-label="Опции">
            {#each options as o, i (i)}<button onclick={() => pick(o, i)}><b>{i + 1}</b> {o}</button>{/each}
          </div>
        {/if}
        {#if undo}<p class="undo"><button class="link" onclick={undoLast} disabled={busy}>Отмени последния ход</button> (връща масата, разказа и хрониката)</p>{/if}
      </div>

      <div class="composer">
        {#if streaming}
          <div class="row"><span class="small">ДМ-ът пише…</span><button class="btn" onclick={() => abort?.abort()}>Спри</button></div>
        {:else if step === 'write' && direct}
          <textarea id="act" rows="3" bind:value={action} placeholder="Какво прави {h?.name}? Например: „Сплашвам Вериса да каже кой е Учителят. Сплашване 17.“ или просто „2“." oninput={() => (err = '')} onkeydown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && sendToDm()}></textarea>
          <div class="row">
            <button class="btn primary" onclick={sendToDm} disabled={busy}>Изпрати на ДМ</button>
            <span class="muted small">Ctrl+Enter изпраща · ≈ {estimateTokens(prompt).toLocaleString('bg-BG')} токена{lastCost !== null ? ` · последният ход ≈ $${lastCost.toFixed(3)}` : ''} · месец ≈ ${monthly.usd.toFixed(2)}</span>
            <span class="grow"></span>
            <button class="link small" onclick={() => (settingsOpen = true)}>Настройки на ДМ</button>
            <button class="link small" onclick={() => (manualMode = true)}>ръчно</button>
          </div>
        {:else if step === 'write'}
          <textarea id="act" rows="3" bind:value={action} placeholder="Какво прави {h?.name}? Например: „Сплашвам Вериса да каже кой е Учителят. Сплашване 17.“ или просто „2“." oninput={() => (err = '')} onkeydown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && copyPrompt()}></textarea>
          <div class="row">
            <button class="btn primary" onclick={copyPrompt}>Копирай за ДМ</button>
            <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Отвори Claude ↗</a>
            <span class="muted small">≈ {estimateTokens(prompt).toLocaleString('bg-BG')} токена · Ctrl+Enter копира</span>
            <span class="grow"></span>
            {#if api.key}
              <button class="link small" onclick={() => (manualMode = false)}>обратно към директния ДМ</button>
            {:else}
              <button class="btn connect" onclick={() => (settingsOpen = true)}>Свържи Claude директно</button>
            {/if}
          </div>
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

    <aside>
      <section>
        <h3>Сцена</h3>
        <textarea rows="3" value={sceneOf(store.game, solo)} onchange={(e) => editScene(e.currentTarget.value)} aria-label="Сцена"></textarea>
        <p class="muted small">ДМ-ът я обновява сам след всеки ход. Можеш и да я поправиш тук.</p>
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
        <details><summary>Подканата ({prompt.length.toLocaleString('bg-BG')} знака)</summary><textarea class="mono" rows="12" readonly value={prompt}></textarea></details>
      </section>

      <section>
        <h3>Край на сесията</h3>
        {#if !solo}
          <p class="muted small">Няма соло дневник (бележка, чието име започва със „Соло“).</p>
        {:else}
          <p class="small">{sessionEntries ? `Ходове в хрониката от тази сесия: ${(sessionEntries.match(/^### /gm) ?? []).length}.` : 'Още няма ходове в тази сесия.'}</p>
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
    </aside>
  </div>
{/if}

<style>
  .center { text-align: center; margin-top: 80px; }
  .play { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) 320px; }
  .main { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; }
  .feed { overflow-y: auto; padding: 20px clamp(14px, 4vw, 40px) 12px; display: flex; flex-direction: column; gap: 14px; }
  .feed > * { width: 100%; max-width: 820px; margin-inline: auto; }
  .top { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; }
  h1 { font: 700 32px var(--sc); color: var(--gold); margin: 0; }
  .hero { font-size: 14px; color: var(--ink-2); }
  .more { align-self: center; width: auto; }
  .who { display: block; font: 700 12px var(--sans); color: var(--ink-3); margin-bottom: 2px; }
  .feed > .you { align-self: flex-end; width: auto; max-width: min(620px, 92%); margin-right: max(0px, calc((100% - 820px) / 2)); background: #23324a; border: 1px solid #34507a; color: #e6eefb; border-radius: 14px 14px 4px 14px; padding: 10px 14px; white-space: pre-wrap; }
  .you .who { color: #9fb8de; }
  .dm { background: var(--page); color: var(--page-ink); border-radius: 4px 14px 14px 14px; padding: 16px 20px; box-shadow: 0 0 0 1px #3a3229; font-size: 17px; }
  .dm.intro .who { color: #8a3b12; }
  .dm :global(p:first-child) { margin-top: 0; }
  .dm :global(p:last-child) { margin-bottom: 0; }
  .opts { display: flex; flex-wrap: wrap; gap: 8px; }
  .opts button { background: var(--bg-2); border: 1px solid #6b5426; color: var(--ink); border-radius: 999px; padding: 8px 14px; text-align: left; min-height: 40px; }
  .opts button:hover { border-color: var(--gold); }
  .opts b { color: var(--gold); margin-right: 4px; }
  .live { outline: 1px dashed #b9a578; }
  .grow { flex: 1; }
  .connect { border-color: #6b5426; color: var(--gold); }
  .undo { font-size: 13px; color: var(--ink-3); margin: 0; }
  .link { background: none; border: 0; color: var(--gold); text-decoration: underline; padding: 0; }
  .composer { border-top: 1px solid var(--line); background: var(--bg-2); padding: 12px clamp(14px, 4vw, 40px); display: grid; gap: 8px; }
  .composer > * { width: 100%; max-width: 820px; margin-inline: auto; }
  textarea, .search { width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font: 16px/1.45 var(--sans); color: var(--ink); resize: vertical; }
  .search { min-height: 38px; padding: 0 10px; }
  .mono { font: 12px/1.4 ui-monospace, monospace; margin-top: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .row a.btn { display: inline-flex; align-items: center; text-decoration: none; color: var(--ink); }
  .small { font-size: 13px; margin: 0; }
  .err { color: #f0a08a; margin: 0; font-size: 14px; }
  .ok { color: #8fd6a8; }
  aside { border-left: 1px solid var(--line); background: var(--bg-2); overflow-y: auto; padding: 16px; display: grid; gap: 22px; align-content: start; }
  h3 { font: 700 17px var(--sc); color: var(--gold); margin: 0 0 8px; }
  aside section { display: grid; gap: 8px; }
  .notes, .hits { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .notes li { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; }
  .notes label, .chk { display: flex; gap: 8px; align-items: center; font-size: 14px; }
  .hits button { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; width: 100%; text-align: left; }
  details summary { cursor: pointer; font-size: 13px; color: var(--ink-2); }
  @media (max-width: 900px) {
    .play { grid-template-columns: 1fr; height: auto; }
    .main { grid-template-rows: auto auto; }
    .feed { overflow: visible; }
    .composer { position: sticky; bottom: 0; z-index: 5; }
    aside { border-left: 0; border-top: 1px solid var(--line); }
  }
</style>

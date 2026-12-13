<script lang="ts">
  import { untrack } from 'svelte'
  import { app } from '../lib/app.svelte'
  import { appendJournal, applyChanges, describe, extractChanges } from '../lib/claude/apply'
  import { buildPrompt, estimateTokens, JOURNAL_PATH, journalTail, relevantNotes, sceneOf, soloNote } from '../lib/claude/prompt'
  import { applySession, buildSessionPrompt, entriesSinceMark, extractSession, markSessionEnd, sessionNumber } from '../lib/claude/session'
  import { noteHref } from '../lib/vault/render'

  const vault = $derived(app.vault!)
  const store = $derived(app.game)
  const solo = $derived(soloNote(vault))

  let action = $state('')
  let includeSecrets = $state(true)
  let journal = $state('')
  let showPrompt = $state(false)
  let copied = $state(false)

  // Journal text (read once per visit, and again after we append to it).
  async function loadJournal() {
    try {
      journal = await vault.source.readText(JOURNAL_PATH)
    } catch {
      journal = ''
    }
  }
  $effect(() => {
    untrack(() => loadJournal())
  })

  // Suggested notes follow the scene and the action (debounced); the player can untick or add.
  let suggested = $state<string[]>([])
  let manual = $state<string[]>([])
  let off = $state<string[]>([])
  $effect(() => {
    const text = (store ? sceneOf(store.game, solo) : '') + '\n' + action + '\n' + (store?.game.battle.tokens.map((t) => t.name).join(' ') ?? '')
    const t = setTimeout(() => (suggested = relevantNotes(vault, text, solo ? [solo.path] : [])), 300)
    return () => clearTimeout(t)
  })
  const chosen = $derived([...new Set([...suggested, ...manual])].filter((p) => !off.includes(p) && vault.notes.has(p)))

  let q = $state('')
  const hits = $derived(q.trim().length > 1 ? vault.find(q, 6).filter((h) => !chosen.includes(h.id)) : [])

  const prompt = $derived(
    store
      ? buildPrompt({ game: store.game, solo, notes: chosen.map((p) => vault.notes.get(p)!), journalTail: journalTail(journal), action, includeSecrets })
      : '',
  )
  const tokens = $derived(estimateTokens(prompt))

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt)
      copied = true
      setTimeout(() => (copied = false), 2000)
    } catch {
      showPrompt = true
    }
  }

  // DM reply
  let reply = $state('')
  const parsed = $derived(reply.trim() ? extractChanges(reply) : null)
  const preview = $derived(parsed?.changes && store ? describe(store.game, parsed.changes) : [])
  let applied = $state('')
  let busy = $state(false)

  async function apply() {
    if (!store || !parsed?.changes) return
    busy = true
    try {
      const c = parsed.changes
      const count = preview.length
      applyChanges(store.game, c)
      store.changed()
      await store.flush()
      if (typeof c.journal === 'string' && c.journal.trim()) {
        await loadJournal()
        const next = appendJournal(journal, (action.trim() ? `**Ход:** ${action.trim()}\n\n` : '') + c.journal.trim())
        await vault.save(JOURNAL_PATH, next)
        journal = next
      }
      applied = `Приложено: ${count} промени.`
      reply = ''
      action = ''
      manual = []
      off = []
    } catch (e) {
      applied = 'Не се приложи: ' + ((e as Error)?.message ?? e)
    } finally {
      busy = false
    }
  }

  // End of session: summary prompt → reply → solo note sections updated.
  let soloText = $state('')
  async function loadSolo() {
    soloText = solo ? await vault.source.readText(solo.path).catch(() => '') : ''
  }
  $effect(() => {
    untrack(() => loadSolo())
  })
  const sessionEntries = $derived(entriesSinceMark(journal))
  const sessionPrompt = $derived(store && soloText ? buildSessionPrompt(soloText, journal, store.game) : '')
  let sessionCopied = $state(false)
  let sessionReply = $state('')
  const sessionParsed = $derived(sessionReply.trim() ? extractSession(sessionReply) : null)
  const sessionPreview = $derived(sessionParsed?.update && soloText ? applySession(soloText, sessionParsed.update) : null)
  let sessionDone = $state('')

  async function copySession() {
    try {
      await navigator.clipboard.writeText(sessionPrompt)
      sessionCopied = true
      setTimeout(() => (sessionCopied = false), 2000)
    } catch {
      sessionDone = 'Браузърът не позволи копиране. Опитай пак.'
    }
  }
  async function applySessionUpdate() {
    if (!solo || !sessionPreview) return
    busy = true
    try {
      await loadSolo()
      const fresh = applySession(soloText, sessionParsed!.update!)
      await vault.save(solo.path, fresh.text)
      await loadJournal()
      const next = markSessionEnd(journal, sessionNumber(soloText))
      await vault.save(JOURNAL_PATH, next)
      journal = next
      soloText = fresh.text
      sessionDone = 'Дневникът е обновен: ' + fresh.changed.join(', ') + '.'
      sessionReply = ''
    } catch (e) {
      sessionDone = 'Не се записа: ' + ((e as Error)?.message ?? e)
    } finally {
      busy = false
    }
  }

  function editScene(v: string) {
    if (!store) return
    store.game.scene = v
    store.changed()
  }
</script>

<div class="wrap">
  <header>
    <h1>Ход за Claude</h1>
    <p class="muted">Пишеш хода → копираш кратката подкана в Claude → поставяш отговора тук → „Приложи“. Масата и хрониката се обновяват сами.</p>
  </header>

  {#if !store || store.status === 'loading'}
    <p class="muted">Зареждам играта…</p>
  {:else if store.status === 'new'}
    <p>Още няма запис на игра. <a href="#/table">Започни от масата</a>.</p>
  {:else}
    <div class="cols">
      <section class="card">
        <h2>1. Твоят ход</h2>
        <label class="lbl" for="scene">Сцена</label>
        <textarea id="scene" rows="2" value={sceneOf(store.game, solo)} onchange={(e) => editScene(e.currentTarget.value)}></textarea>

        <label class="lbl" for="act">Какво прави {store.game.hero.name}?</label>
        <textarea id="act" rows="4" bind:value={action} placeholder="Сплашвам Вериса да каже кой е Учителят. Сплашване с предимство: 17 и 9 → 17."></textarea>

        <div class="lbl">Бележки, които отиват с хода</div>
        <ul class="notes">
          {#each [...new Set([...suggested, ...manual])].filter((p) => vault.notes.has(p)) as p (p)}
            <li>
              <label><input type="checkbox" checked={!off.includes(p)} onchange={(e) => (off = e.currentTarget.checked ? off.filter((x) => x !== p) : [...off, p])} /> {vault.notes.get(p)?.title}</label>
              <a href={noteHref(p)} class="muted">виж</a>
            </li>
          {:else}
            <li class="muted">Няма разпознати бележки. Добави ръчно, ако трябва.</li>
          {/each}
        </ul>
        <input class="search" type="search" bind:value={q} placeholder="+ добави бележка: Нулб, Иселда…" aria-label="Добави бележка" />
        {#if hits.length}
          <ul class="hits">
            {#each hits as h (h.id)}<li><button onclick={() => { manual = [...manual, h.id]; q = '' }}>{h.title}</button></li>{/each}
          </ul>
        {/if}

        <label class="chk"><input type="checkbox" bind:checked={includeSecrets} /> Изпрати и тайните на ДМ-а (тайни, ходове на злото)</label>

        <div class="acts">
          <button class="btn primary" onclick={copy}>{copied ? 'Копирано' : 'Копирай подканата'}</button>
          <button class="btn" onclick={() => (showPrompt = !showPrompt)} aria-expanded={showPrompt}>{showPrompt ? 'Скрий' : 'Покажи'} подканата</button>
          <span class="size" title="Приблизително">≈ {tokens.toLocaleString('bg-BG')} токена · {prompt.length.toLocaleString('bg-BG')} знака</span>
        </div>
        {#if showPrompt}<textarea class="prompt" readonly rows="16" value={prompt}></textarea>{/if}
      </section>

      <section class="card">
        <h2>2. Отговорът на ДМ</h2>
        <textarea rows="10" bind:value={reply} placeholder="Постави целия отговор на Claude тук, заедно с блока ```игра"></textarea>
        {#if parsed}
          {#if parsed.error}<p class="err" role="alert">{parsed.error}</p>{/if}
          {#if !parsed.changes && !parsed.error}<p class="muted">В отговора няма блок с промени. Ако нищо не се променя на масата, не е нужно да прилагаш.</p>{/if}
          {#if preview.length}
            <h3>Ще се промени</h3>
            <ul class="changes">{#each preview as line, i (i)}<li>{line}</li>{/each}</ul>
            <button class="btn primary" onclick={apply} disabled={busy}>{busy ? 'Прилагам…' : 'Приложи'}</button>
          {/if}
        {/if}
        {#if applied}<p class="ok" role="status">{applied} <a href="#/table">Към масата</a></p>{/if}

        <h3>Хроника</h3>
        {#if journal.trim()}
          <pre class="journal">{journalTail(journal, 3, 1200)}</pre>
          <a href={noteHref(JOURNAL_PATH)}>Цялата хроника</a>
        {:else}
          <p class="muted">Празна е. Записите от отговорите на ДМ отиват в <code>{JOURNAL_PATH}</code>.</p>
        {/if}
      </section>

      <section class="card">
        <h2>3. Край на сесията</h2>
        {#if !solo}
          <p class="muted">Няма соло дневник (бележка, чието име започва със „Соло“).</p>
        {:else}
          <p class="muted">Claude обобщава хрониката от тази сесия и обновява <a href={noteHref(solo.path)}>{solo.title}</a>: текущо състояние, NPC-та, тайни и ходове на злото, плюс нова точка в „Какво се случи“.</p>
          <p>{sessionEntries ? `Записи от тази сесия: ${(sessionEntries.match(/^### /gm) ?? []).length}.` : 'Още няма записи в хрониката от тази сесия.'}</p>
          <div class="acts">
            <button class="btn primary" onclick={copySession} disabled={!sessionEntries}>{sessionCopied ? 'Копирано' : 'Копирай подкана за обобщение'}</button>
            <span class="size">≈ {estimateTokens(sessionPrompt).toLocaleString('bg-BG')} токена</span>
          </div>
          <textarea rows="6" bind:value={sessionReply} placeholder="Постави отговора на Claude с блока ```соло"></textarea>
          {#if sessionParsed?.error}<p class="err" role="alert">{sessionParsed.error}</p>{/if}
          {#if sessionPreview}
            <h3>Ще се обнови</h3>
            <ul class="changes">{#each sessionPreview.changed as c (c)}<li>{c}</li>{/each}</ul>
            <button class="btn primary" onclick={applySessionUpdate} disabled={busy}>Обнови дневника и започни нова сесия</button>
          {/if}
          {#if sessionDone}<p class="ok" role="status">{sessionDone}</p>{/if}
        {/if}
      </section>
    </div>
  {/if}
</div>

<style>
  .wrap { max-width: 1240px; margin: 0 auto; padding: 24px clamp(16px, 4vw, 40px) 64px; }
  h1 { font: 700 36px var(--sc); color: var(--gold); margin: 0; }
  header p { margin: 4px 0 20px; }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 460px), 1fr)); gap: 20px; align-items: start; }
  .card { background: var(--bg-2); border: 1px solid var(--line); border-radius: 12px; padding: 18px; display: grid; gap: 10px; }
  h2 { font: 700 21px var(--sc); color: var(--ink); margin: 0; }
  h3 { font: 700 16px var(--sc); color: var(--ink-2); margin: 8px 0 0; }
  .lbl { font-size: 14px; font-weight: 600; color: var(--ink-2); }
  textarea, .search { width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font: 16px/1.45 var(--sans); color: var(--ink); resize: vertical; }
  .search { min-height: 40px; padding: 0 12px; }
  .prompt { font: 13px/1.45 ui-monospace, monospace; color: var(--ink-2); }
  .notes, .hits, .changes { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .notes li { display: flex; justify-content: space-between; gap: 8px; font-size: 15px; }
  .notes label { display: flex; gap: 8px; align-items: center; }
  .hits button { background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; width: 100%; text-align: left; }
  .chk { display: flex; gap: 8px; align-items: center; font-size: 15px; }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .size { font-size: 13px; color: var(--ink-3); }
  .changes li { padding: 6px 10px; background: var(--bg); border-radius: 8px; font-size: 15px; }
  .err { color: #f0a08a; margin: 0; }
  .ok { color: #8fd6a8; margin: 0; }
  .journal { white-space: pre-wrap; font: 15px/1.5 var(--serif); background: var(--bg); padding: 12px; border-radius: 10px; margin: 0; max-height: 320px; overflow: auto; }
</style>

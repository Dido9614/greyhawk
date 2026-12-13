<script lang="ts">
  import { untrack } from 'svelte'
  import { characterId, diffHero, importHero, parseDdb, serviceUrl, type DdbHero } from '../../lib/ddb/import'
  import type { GameStore } from '../../lib/game/store.svelte'

  let { store, onclose }: { store: GameStore; onclose: () => void } = $props()

  const savedId = untrack(() => store.game.hero.ddbId)
  let link = $state(savedId ? `https://www.dndbeyond.com/characters/${savedId}` : '')
  let pasted = $state('')
  let hero = $state<DdbHero | null>(null)
  let err = $state('')
  let manual = $state(false)
  let busy = $state(false)

  const id = $derived(characterId(link))
  const changes = $derived(hero ? diffHero(store.game, hero) : [])

  async function fetchIt() {
    err = ''
    hero = null
    if (!id) {
      err = 'Постави връзката към листа, например https://www.dndbeyond.com/characters/174093785'
      return
    }
    busy = true
    try {
      const r = await fetch(serviceUrl(id))
      if (!r.ok) throw new Error('HTTP ' + r.status)
      hero = parseDdb(await r.text())
    } catch {
      // D&D Beyond usually does not let other sites read the sheet directly.
      manual = true
    } finally {
      busy = false
    }
  }

  function fromPaste() {
    err = ''
    try {
      hero = parseDdb(pasted)
    } catch (e) {
      hero = null
      err = (e as Error).message.includes('JSON') && !(e as Error).message.includes('D&D') ? 'Текстът не е валиден JSON. Копирай цялата страница (Ctrl+A, Ctrl+C).' : (e as Error).message
    }
  }

  function apply() {
    if (!hero) return
    importHero(store.game, hero)
    store.changed()
    onclose()
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dlg" role="dialog" aria-modal="true" aria-label="Внос от D&D Beyond">
    <header><h2>Внос от D&D Beyond</h2><button class="btn" onclick={onclose}>Затвори</button></header>

    <label class="lbl" for="ddb">Връзка към листа на героя</label>
    <div class="row">
      <input id="ddb" bind:value={link} placeholder="https://www.dndbeyond.com/characters/174093785" />
      <button class="btn primary" onclick={fetchIt} disabled={busy}>{busy ? 'Опитвам…' : 'Вземи'}</button>
    </div>

    {#if manual && id}
      <div class="manual">
        <p>D&D Beyond не позволява на други сайтове да четат листа директно. Има заобиколен път, отнема 10 секунди:</p>
        <ol>
          <li>Отвори <a href={serviceUrl(id)} target="_blank" rel="noopener noreferrer">данните на героя</a> в нов раздел. Листът трябва да е публичен, или да си влязъл в D&D Beyond.</li>
          <li>Натисни <b>Ctrl+A</b>, после <b>Ctrl+C</b>.</li>
          <li>Постави тук:</li>
        </ol>
        <textarea rows="4" bind:value={pasted} placeholder={'{"success":true,"data":{…'} oninput={() => (err = '')}></textarea>
        <button class="btn" onclick={fromPaste} disabled={!pasted.trim()}>Прочети</button>
      </div>
    {/if}
    {#if err}<p class="err" role="alert">{err}</p>{/if}

    {#if hero}
      <div class="sum">
        <b>{hero.name}</b> · {hero.classes} · HP {hero.hp}/{hero.maxHp} · AC {hero.ac} · {hero.speed} ф. · иниц. {hero.initBonus >= 0 ? '+' : ''}{hero.initBonus}
        <div class="muted">{Object.entries(hero.scores).map(([k, v]) => `${k} ${v}`).join(' · ')}</div>
      </div>
      {#if changes.length}
        <ul class="changes">{#each changes as c, i (i)}<li>{c}</li>{/each}</ul>
      {:else}
        <p class="muted">Масата вече е същата като листа.</p>
      {/if}
      <p class="muted small">Ресурсите със същото име се сменят с тези от листа. Тези, които съществуват само на масата, остават.</p>
      <button class="btn primary" onclick={apply}>Внеси</button>
    {/if}
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 60; background: rgba(6,6,8,.75); display: grid; place-items: center; padding: 16px; }
  .dlg { width: min(640px, 100%); max-height: 100%; overflow-y: auto; background: var(--bg-2); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; display: grid; gap: 10px; }
  header { display: flex; align-items: center; }
  h2 { font: 700 24px var(--sc); color: var(--gold); margin: 0; flex: 1; }
  .lbl { font-size: 14px; font-weight: 600; color: var(--ink-2); }
  .row { display: flex; gap: 8px; }
  .row input { flex: 1; }
  input, textarea { min-height: 40px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 16px; width: 100%; }
  textarea { font: 13px ui-monospace, monospace; }
  .manual { background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 12px; display: grid; gap: 8px; }
  .manual p, .manual ol { margin: 0; }
  .sum { background: #2a2416; border: 1px solid #6b5426; border-radius: 10px; padding: 10px 12px; }
  .changes { list-style: none; padding: 0; margin: 0; display: grid; gap: 4px; }
  .changes li { background: var(--bg); padding: 6px 10px; border-radius: 8px; font-size: 15px; }
  .err { color: #f0a08a; margin: 0; }
  .small { font-size: 13px; margin: 0; }
</style>

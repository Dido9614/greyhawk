<script lang="ts">
  import { app } from '../../lib/app.svelte'
  import { emptyGame, fogOf, nextRound, SAVE_PATH, setFog, setMap, type AreaShape } from '../../lib/game/state'
  import MapPicker from '../MapPicker.svelte'
  import BattleMap, { type Tool } from './BattleMap.svelte'
  import HeroPanel from './HeroPanel.svelte'
  import InitiativePanel from './InitiativePanel.svelte'
  import DdbImport from './DdbImport.svelte'
  import TokenList from './TokenList.svelte'

  const store = $derived(app.game)
  let picking = $state(false)
  const nameOf = (p: string) => p.split('/').pop()!.replace(/\.\w+$/, '').replace(/^~/, '')

  let tool = $state<Tool>('move')
  let selected = $state<string | null>(null)
  let areaShape = $state<AreaShape>('circle')
  let areaSize = $state(20)
  let map: BattleMap | undefined = $state()
  let side = $state(true)
  let fogMode = $state<'r' | 'h'>('r')
  let peek = $state(true)
  let importing = $state(false)
  const fog = $derived(store ? fogOf(store.game, store.game.battle.map) : null)
  function fogSet(on: boolean, reveal?: boolean) {
    if (!store) return
    const map = store.game.battle.map
    setFog(store.game, map, reveal === undefined ? { on } : { on, ops: reveal ? [['r', -2000, -2000, 5000, 5000]] : [] })
    store.changed()
  }
  function center(id: string) {
    const t = store?.game.battle.tokens.find((k) => k.id === id)
    if (t) map?.centerOn(t)
  }

  const TOOLS: [Tool, string][] = [['move', 'Местене'], ['ruler', 'Линийка'], ['area', 'Зона'], ['fog', 'Мъгла'], ['grid', 'Мрежа']]
  const SHAPES: [AreaShape, string][] = [['circle', 'Кръг (радиус)'], ['cube', 'Куб'], ['cone', 'Конус'], ['line', 'Линия']]

  function pickMap(p: string | null) {
    picking = false
    if (!store) return
    setMap(store.game, p)
    store.changed()
  }
  function round() {
    if (!store) return
    nextRound(store.game)
    store.changed()
  }
  function dropArea(id: string) {
    if (!store) return
    store.game.battle.areas = store.game.battle.areas.filter((a) => a.id !== id)
    store.changed()
  }

  let heroName = $state('')
  async function start() {
    if (!store) return
    const g = emptyGame()
    if (heroName.trim()) g.hero.name = heroName.trim()
    await store.create(g)
  }

  const statusText = $derived(
    !store ? '' : store.status === 'saving' ? 'Записвам…' : store.status === 'saved' ? 'Записано в трезора' : store.status === 'error' ? 'Грешка при запис' : store.status === 'new' ? 'Няма запис' : 'Зареждам…',
  )
  const fmtTime = (t: string) => (t ? new Date(t).toLocaleTimeString('bg-BG', { hour: '2-digit', minute: '2-digit' }) : '')
  const SHAPE_NAME: Record<AreaShape, string> = { circle: 'Кръг', cube: 'Куб', cone: 'Конус', line: 'Линия' }
</script>

{#if importing && store}
  <DdbImport {store} onclose={() => (importing = false)} />
{/if}

{#if picking && store}
  <MapPicker current={store.game.battle.map} onpick={pickMap} onclose={() => (picking = false)} />
{/if}

{#if !store || store.status === 'loading'}
  <p class="center muted">Зареждам играта…</p>
{:else if store.status === 'new'}
  <div class="setup">
    <h1>Масата за игра</h1>
    <p>Няма запис на игра в трезора. Ще създам <code>{SAVE_PATH}</code>, където се пазят героят, бойната карта и дневникът. Claude чете и записва същия файл.</p>
    <form onsubmit={(e) => { e.preventDefault(); start() }}>
      <input bind:value={heroName} placeholder="Име на героя" aria-label="Име на героя" />
      <button class="btn primary">Започни</button>
    </form>
  </div>
{:else}
  <div class="table" class:noside={!side}>
    <div class="bar">
      <button class="btn mapbtn" onclick={() => (picking = true)} title="Смени картата">🗺 {store.game.battle.map ? nameOf(store.game.battle.map) : 'Празна мрежа'}</button>
      <div class="seg" role="group" aria-label="Инструмент">
        {#each TOOLS as [k, label] (k)}<button class:on={tool === k} onclick={() => (tool = tool === k && k === 'grid' ? 'move' : k)}>{label}</button>{/each}
      </div>
      {#if tool === 'fog' && fog}
        <div class="seg" role="group" aria-label="Мъгла">
          <button class:on={fogMode === 'r'} onclick={() => (fogMode = 'r')}>Разкрий</button>
          <button class:on={fogMode === 'h'} onclick={() => (fogMode = 'h')}>Скрий</button>
        </div>
        <button class="btn" onclick={() => fogSet(true, true)}>Разкрий всичко</button>
        <button class="btn" onclick={() => fogSet(true, false)}>Скрий всичко</button>
        <button class="btn" onclick={() => fogSet(!fog.on)}>{fog.on ? 'Изключи мъглата' : 'Включи мъглата'}</button>
        <label class="sz"><input type="checkbox" bind:checked={peek} /> надникни под нея</label>
      {/if}
      {#if tool === 'area'}
        <select bind:value={areaShape} aria-label="Форма">{#each SHAPES as [k, l]}<option value={k}>{l}</option>{/each}</select>
        <label class="sz"><input type="number" min="5" step="5" bind:value={areaSize} aria-label="Размер" /> ф.</label>
      {/if}
      <div class="seg">
        <button onclick={() => map?.zoom(0.8)} aria-label="Намали">−</button>
        <button onclick={() => map?.fitView()}>Цяла</button>
        <button onclick={() => map?.zoom(1.25)} aria-label="Увеличи">+</button>
      </div>
      <a class="btn turn" href="#/turn">Ход за Claude</a>
      <span class="round">Рунд {store.game.battle.round}</span>
      <button class="btn" onclick={round}>Нов рунд</button>
      <span class="sync" class:err={store.status === 'error'} title={store.message}>{statusText}</span>
      <button class="btn panel" onclick={() => (side = !side)} aria-expanded={side}>{side ? 'Скрий панела' : 'Панел'}</button>
    </div>
    {#if store.message}<div class="msg" role="status">{store.message} <button onclick={() => (store.message = '')} aria-label="Затвори">✕</button></div>{/if}

    <div class="map">
      <BattleMap bind:this={map} {store} {tool} bind:selected {areaShape} {areaSize} {fogMode} {peek} />
    </div>

    {#if side}
      <aside>
        <HeroPanel {store} onimport={() => (importing = true)} />
        <InitiativePanel {store} oncenter={center} />
        <TokenList {store} bind:selected oncenter={(t) => map?.centerOn(t)} spawnCell={() => map?.visibleCenterCell() ?? [0, 0]} />
        {#if store.game.battle.areas.length}
          <section>
            <h3>Зони</h3>
            <div class="areas">
              {#each store.game.battle.areas as a (a.id)}<button class="chip" onclick={() => dropArea(a.id)} title="Махни">{a.label || SHAPE_NAME[a.shape]} {a.size} ф. ✕</button>{/each}
            </div>
          </section>
        {/if}
        <section>
          <h3>Дневник</h3>
          <ol class="log">
            {#each store.game.log.slice(-25).reverse() as e, i (e.t + i)}<li><time>{fmtTime(e.t)}</time> {e.text}</li>{/each}
          </ol>
        </section>
      </aside>
    {/if}
  </div>
{/if}

<style>
  .center { text-align: center; margin-top: 80px; }
  .setup { max-width: 560px; margin: 60px auto; padding: 0 20px; display: grid; gap: 12px; }
  .setup h1 { font: 700 40px var(--sc); color: var(--gold); margin: 0; }
  .setup form { display: flex; gap: 8px; }
  .setup input { flex: 1; min-height: 44px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 0 12px; font-size: 16px; }
  .table { height: 100%; display: grid; grid-template-columns: minmax(0, 1fr) 340px; grid-template-rows: auto auto minmax(0, 1fr); }
  .table.noside { grid-template-columns: minmax(0, 1fr); }
  .bar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 12px; background: var(--bg-2); border-bottom: 1px solid var(--line); }
  .mapbtn { max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bar select, .sz input { min-height: 38px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 8px; max-width: 260px; }
  .sz input[type=number] { width: 64px; }
  .sz { display: flex; gap: 6px; align-items: center; }
  .sz { font-size: 14px; color: var(--ink-2); }
  .seg { display: flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .seg button { min-height: 38px; padding: 0 12px; background: var(--bg-3); border: 0; border-right: 1px solid var(--line); }
  .seg button:last-child { border-right: 0; }
  .seg button.on { background: var(--gold); color: #20180a; font-weight: 700; }
  .turn { display: inline-flex; align-items: center; text-decoration: none; color: var(--gold); border-color: #6b5426; }
  .round { font: 700 16px var(--sc); color: var(--gold); margin-left: auto; }
  .sync { font-size: 13px; color: var(--ink-3); }
  .sync.err { color: #f0806a; }
  .msg { grid-column: 1 / -1; background: #3a2f1c; color: var(--gold); padding: 6px 12px; font-size: 14px; display: flex; justify-content: space-between; }
  .msg button { background: none; border: 0; color: inherit; }
  .map { min-height: 0; grid-row: 3; }
  aside { grid-row: 3; min-height: 0; overflow-y: auto; border-left: 1px solid var(--line); background: var(--bg-2); padding: 14px; display: grid; gap: 20px; align-content: start; }
  h3 { font: 700 17px var(--sc); color: var(--gold); margin: 0 0 8px; }
  .areas { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { background: #4a2b18; border: 1px solid #6d4024; color: #f3c9a5; border-radius: 999px; padding: 4px 10px; font-size: 13px; }
  .log { list-style: none; margin: 0; padding: 0; font-size: 14px; color: var(--ink-2); display: grid; gap: 4px; }
  .log time { color: var(--ink-3); font-size: 12px; margin-right: 4px; }
  @media (max-width: 900px) {
    .table { grid-template-columns: 1fr; grid-template-rows: auto auto minmax(320px, 60vh) auto; height: auto; min-height: 100%; }
    .map { grid-row: 3; height: 60vh; }
    aside { grid-row: 4; border-left: 0; border-top: 1px solid var(--line); overflow: visible; }
  }
</style>

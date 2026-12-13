<script lang="ts">
  import { endCombat, initiativeOrder, nextTurn, rollInitiative, setInit, startCombat } from '../../lib/game/state'
  import type { GameStore } from '../../lib/game/store.svelte'

  let { store, oncenter }: { store: GameStore; oncenter: (id: string) => void } = $props()

  const b = $derived(store.game.battle)
  const order = $derived(initiativeOrder(store.game))
  const waiting = $derived(b.tokens.filter((t) => typeof t.init !== 'number'))
  const inCombat = $derived(b.turn !== null && order.some((t) => t.id === b.turn))
  const current = $derived(order.find((t) => t.id === b.turn))

  function set(id: string, v: string) {
    setInit(store.game, id, v.trim() === '' ? undefined : Number(v))
    store.changed()
  }
  function roll() {
    rollInitiative(store.game)
    store.changed()
  }
  function start() {
    roll()
    startCombat(store.game)
    store.changed()
    if (store.game.battle.turn) oncenter(store.game.battle.turn)
  }
  function next() {
    nextTurn(store.game)
    store.changed()
    if (store.game.battle.turn) oncenter(store.game.battle.turn)
  }
  function stop() {
    endCombat(store.game)
    store.changed()
  }
  const sign = (v?: number) => (v ? (v > 0 ? '+' + v : String(v)) : '+0')
</script>

<section>
  <h3>Инициатива {#if inCombat}<span class="r">· рунд {b.round}</span>{/if}</h3>

  {#if inCombat && current}
    <div class="now">
      <span>На ход: <b>{current.name}</b></span>
      <button class="btn primary" onclick={next}>Следващ ход →</button>
    </div>
  {/if}

  {#if order.length}
    <ol class="order">
      {#each order as t (t.id)}
        <li class:cur={t.id === b.turn} class:out={t.hp <= 0}>
          <input type="number" value={t.init} aria-label="Инициатива на {t.name}" onchange={(e) => set(t.id, e.currentTarget.value)} />
          <button class="nm" onclick={() => oncenter(t.id)}>{t.name}</button>
          <span class="muted">{sign(t.initBonus)}</span>
        </li>
      {/each}
    </ol>
  {/if}

  {#if waiting.length}
    <p class="muted small">Без инициатива: {waiting.map((t) => t.name).join(', ')}.{#if waiting.some((t) => t.kind === 'pc')} Напиши хвърлянето на героя от D&D Beyond:{/if}</p>
    {#each waiting.filter((t) => t.kind === 'pc') as t (t.id)}
      <label class="pc">{t.name} <input type="number" placeholder="d20 {sign(t.initBonus)}" aria-label="Инициатива на {t.name}" onchange={(e) => set(t.id, e.currentTarget.value)} /></label>
    {/each}
  {/if}

  <div class="acts">
    {#if !inCombat}
      <button class="btn primary" onclick={start} disabled={!b.tokens.length}>Започни боя</button>
      <button class="btn" onclick={roll} disabled={!waiting.some((t) => t.kind !== 'pc')}>Хвърли за враговете</button>
    {:else}
      <button class="btn" onclick={roll} disabled={!waiting.some((t) => t.kind !== 'pc')}>Хвърли за новите</button>
      <button class="btn" onclick={stop}>Край на боя</button>
    {/if}
  </div>
  <p class="muted small">„Започни боя“ хвърля d20 + бонус за всички без инициатива, освен героя. Бонусът на жетон се задава при създаване, а за героя идва от D&D Beyond.</p>
</section>

<style>
  h3 { font: 700 17px var(--sc); color: var(--gold); margin: 0 0 8px; }
  .r { color: var(--ink-2); font-size: 15px; }
  .now { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #3a2216; border: 1px solid var(--ember); border-radius: 10px; padding: 8px 10px; margin-bottom: 8px; }
  .order { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 4px; }
  .order li { display: grid; grid-template-columns: 56px minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 4px 6px; border-radius: 8px; background: var(--bg); border: 1px solid var(--line); }
  .order li.cur { border-color: var(--ember); background: #2a1a12; }
  .order li.out { opacity: .5; }
  input { min-height: 32px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 6px; width: 100%; }
  .nm { background: none; border: 0; text-align: left; font-weight: 600; padding: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pc { display: grid; grid-template-columns: 1fr 110px; gap: 8px; align-items: center; margin-bottom: 6px; font-weight: 600; }
  .acts { display: flex; flex-wrap: wrap; gap: 6px; }
  .small { font-size: 13px; margin: 6px 0; }
</style>

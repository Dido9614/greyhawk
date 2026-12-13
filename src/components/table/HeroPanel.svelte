<script lang="ts">
  import { addLog, damageHero, rest, setHeroHp } from '../../lib/game/state'
  import type { GameStore } from '../../lib/game/store.svelte'

  let { store, onimport }: { store: GameStore; onimport?: () => void } = $props()
  const h = $derived(store.game.hero)

  let amount = $state<number | null>(null)
  let err = $state('')
  let cond = $state('')

  function apply(kind: 'dmg' | 'heal' | 'temp') {
    const n = Math.round(Number(amount))
    if (!n || n < 0) {
      err = 'Напиши число.'
      return
    }
    err = ''
    if (kind === 'dmg') damageHero(store.game, n)
    else if (kind === 'heal') setHeroHp(store.game, h.hp + n)
    else {
      store.game.hero.tempHp = Math.max(h.tempHp, n)
      addLog(store.game, `${h.name}: ${n} временни HP`)
    }
    amount = null
    store.changed()
  }

  function useRes(i: number, d: number) {
    const r = store.game.hero.resources[i]
    const next = Math.min(r.max, Math.max(0, r.cur + d))
    if (next === r.cur) return
    r.cur = next
    addLog(store.game, `${h.name}: ${r.name} ${next}/${r.max}`)
    store.changed()
  }

  function addCond(e: SubmitEvent) {
    e.preventDefault()
    const c = cond.trim()
    if (!c || h.conditions.includes(c)) return
    store.game.hero.conditions.push(c)
    addLog(store.game, `${h.name}: ${c}`)
    cond = ''
    store.changed()
  }
  function dropCond(c: string) {
    store.game.hero.conditions = h.conditions.filter((x) => x !== c)
    addLog(store.game, `${h.name}: вече не е ${c}`)
    store.changed()
  }
  function doRest(kind: 'short' | 'long') {
    rest(store.game, kind)
    store.changed()
  }

  const pct = $derived(Math.max(0, Math.min(1, h.hp / Math.max(1, h.maxHp))))
</script>

<section class="hero">
  <header>
    <h2>{h.name}</h2>
    <span class="ac" title="Клас на бронята">AC {h.ac}</span>
    <span class="sp" title="Скорост">{h.speed} ф.</span>
    {#if onimport}<button class="sp ddb" onclick={onimport} title="Внеси HP, AC и ресурсите от D&D Beyond">D&D Beyond</button>{/if}
  </header>

  <div class="hpline">
    <div class="bar" role="meter" aria-label="Здраве" aria-valuenow={h.hp} aria-valuemin="0" aria-valuemax={h.maxHp}>
      <i style="width:{pct * 100}%;background:{pct > 0.5 ? '#4fb07c' : pct > 0.25 ? '#e0b040' : '#d94a3d'}"></i>
      <b>{h.hp} / {h.maxHp}{h.tempHp ? ` +${h.tempHp}` : ''}</b>
    </div>
  </div>
  <div class="dmg">
    <input type="number" min="0" placeholder="7" bind:value={amount} aria-label="Количество HP" oninput={() => (err = '')} onkeydown={(e) => e.key === 'Enter' && apply('dmg')} />
    <button class="btn red" onclick={() => apply('dmg')}>Щета</button>
    <button class="btn green" onclick={() => apply('heal')}>Лек</button>
    <button class="btn" onclick={() => apply('temp')} title="Временни HP">Врем.</button>
  </div>
  {#if err}<p class="err" role="alert">{err}</p>{/if}

  {#if h.resources.length}
    <ul class="res">
      {#each h.resources as r, i (r.name)}
        <li>
          <span class="rn">{r.name}</span>
          <span class="pips" aria-label="{r.cur} от {r.max}">
            {#each Array(r.max) as _, k}<i class:on={k < r.cur}></i>{/each}
          </span>
          <button class="mini" aria-label="Използвай {r.name}" onclick={() => useRes(i, -1)} disabled={r.cur <= 0}>−</button>
          <button class="mini" aria-label="Върни {r.name}" onclick={() => useRes(i, 1)} disabled={r.cur >= r.max}>+</button>
        </li>
      {/each}
    </ul>
  {/if}

  <div class="conds">
    {#each h.conditions as c (c)}<button class="chip" onclick={() => dropCond(c)} title="Махни">{c} ✕</button>{/each}
    <form onsubmit={addCond}><input bind:value={cond} placeholder="+ състояние: отровен…" aria-label="Добави състояние" /></form>
  </div>

  <div class="rest">
    <button class="btn" onclick={() => doRest('short')}>Кратък отдих</button>
    <button class="btn" onclick={() => doRest('long')}>Дълъг отдих</button>
  </div>
</section>

<style>
  .hero { display: grid; gap: 10px; }
  header { display: flex; align-items: baseline; gap: 10px; }
  h2 { font: 700 22px var(--sc); color: var(--gold); margin: 0; flex: 1; }
  .ddb { border: 1px solid #6b5426; color: var(--gold); cursor: pointer; }
  .ac, .sp { font-size: 13px; padding: 2px 8px; border-radius: 999px; background: var(--bg-3); color: var(--ink-2); }
  .bar { position: relative; height: 30px; border-radius: 8px; background: #2b1d1d; overflow: hidden; }
  .bar i { position: absolute; inset: 0 auto 0 0; transition: width .2s; }
  .bar b { position: relative; display: grid; place-items: center; height: 100%; font-size: 15px; text-shadow: 0 1px 2px #000; }
  .dmg { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 6px; }
  .dmg input, .conds input { min-height: 38px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; font-size: 16px; width: 100%; }
  .btn.red { background: #5a2420; border-color: #7a3028; }
  .btn.green { background: #1f4630; border-color: #2c6142; }
  .err { color: #f0a08a; margin: 0; font-size: 13px; }
  .res { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .res li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 6px; align-items: center; font-size: 14px; }
  .rn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pips { display: flex; gap: 3px; }
  .pips i { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid var(--gold); }
  .pips i.on { background: var(--gold); }
  .mini { width: 30px; height: 30px; border-radius: 6px; background: var(--bg-3); border: 1px solid var(--line); }
  .mini:disabled { opacity: .35; }
  .conds { display: flex; flex-wrap: wrap; gap: 6px; }
  .conds form { flex: 1 1 160px; }
  .chip { background: #4a2b18; border: 1px solid #6d4024; color: #f3c9a5; border-radius: 999px; padding: 4px 10px; font-size: 13px; }
  .rest { display: flex; gap: 6px; }
  .rest .btn { flex: 1; }
</style>

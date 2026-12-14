<script lang="ts">
  import { app } from '../../lib/app.svelte'
  import type { Mode } from '../../lib/game/dice'
  import { changeItems, COINS } from '../../lib/game/state'
  import { attacksOf, findItem, isConsumable, searchNotes } from '../../lib/game/srd'
  import type { GameStore } from '../../lib/game/store.svelte'
  import { noteHref } from '../../lib/vault/render'

  let { store, onroll, onuse }: { store: GameStore; onroll: (label: string, formula: string, mode: Mode) => void; onuse: (text: string) => void } = $props()

  const vault = $derived(app.vault!)
  const h = $derived(store.game.hero)
  const attacks = $derived(attacksOf(h, vault))
  let mode = $state<Mode>(undefined)
  const sg = (n: number) => (n >= 0 ? '+' + n : String(n))
  const d20 = (n: number) => 'd20' + (n ? sg(n) : '')

  // ---- Inventory ----
  function qty(name: string, d: number) {
    changeItems(store.game, name, d)
    store.changed()
  }
  function equip(i: number, v: boolean) {
    const it = store.game.hero.inventory[i]
    if (v) it.equipped = true
    else delete it.equipped
    store.changed()
  }
  function override(i: number, hit: string, dmg: string) {
    const it = store.game.hero.inventory[i]
    if (hit.trim() === '') delete it.hit
    else if (Number.isFinite(+hit)) it.hit = Math.round(+hit)
    if (dmg.trim()) it.dmg = dmg.trim()
    else delete it.dmg
    store.changed()
  }
  let q = $state('')
  let addQty = $state(1)
  const hits = $derived(q.trim().length > 1 ? searchNotes(vault, q, 'item', 6) : [])
  function addItem(name: string, note?: string) {
    const nm = name.trim()
    if (!nm) return
    changeItems(store.game, nm, Math.max(1, Math.round(addQty)), note ?? findItem(vault, nm))
    store.changed()
    q = ''
    addQty = 1
  }
  function coin(k: (typeof COINS)[number], v: number) {
    store.game.hero.money[k] = Math.max(0, Math.round(v || 0))
    store.changed()
  }
</script>

<section>
  <div class="mode" role="radiogroup" aria-label="Режим на хвърлянията">
    {#each [[undefined, 'Нормално'], ['adv', 'Предимство'], ['dis', 'Неизгода']] as [m, label] (label)}
      <button role="radio" aria-checked={mode === m} class:on={mode === m} onclick={() => (mode = m as Mode)}>{label}</button>
    {/each}
  </div>

  <h3>Атаки</h3>
  {#if attacks.length}
    <ul class="atk">
      {#each attacks as a (a.item.name)}
        {@const i = h.inventory.indexOf(a.item)}
        <li>
          <div class="an"><b>{a.name}</b>{#if a.item.equipped}<span class="eq" title="В ръка">●</span>{/if}</div>
          <div class="ab">
            {#if a.hit !== null}<button class="roll" onclick={() => onroll(`Атака с ${a.name}`, d20(a.hit!), mode)}>Атака {sg(a.hit)}</button>{/if}
            {#if a.dmg}<button class="roll" onclick={() => onroll(`Щета с ${a.name}`, a.dmg!.split(' ')[0], undefined)}>Щета {a.dmg}</button>{/if}
            {#if a.info?.versatile && h.scores}<button class="roll small" onclick={() => onroll(`Щета с ${a.name} (с две ръце)`, a.info!.versatile + a.dmg!.split(' ')[0].replace(/^\d+d\d+/, ''), undefined)}>с две ръце</button>{/if}
          </div>
          {#if a.note}<p class="muted small">{a.note}</p>{/if}
          <details class="small"><summary>Ръчно</summary>
            <form class="ov" onsubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); override(i, String(f.get('hit')), String(f.get('dmg'))) }}>
              <input name="hit" type="number" value={a.item.hit ?? ''} placeholder="атака" aria-label="Бонус за атака" />
              <input name="dmg" value={a.item.dmg ?? ''} placeholder="щета, напр. 1d6+3" aria-label="Щета" />
              <button class="mini">OK</button>
            </form>
          </details>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted small">Няма оръжия. Добави оръжие в снаряжението по-долу (име от SRD, напр. Scimitar).</p>
  {/if}

  {#if h.saves && h.skills}
    <h3>Спасителни хвърляния</h3>
    <div class="grid six">
      {#each Object.entries(h.saves) as [k, v] (k)}<button class="roll" onclick={() => onroll(`Спасително хвърляне ${k}`, d20(v), mode)}>{k} {sg(v)}</button>{/each}
    </div>
    <h3>Умения</h3>
    <div class="grid">
      {#each Object.entries(h.skills) as [k, v] (k)}<button class="roll sk" onclick={() => onroll(k, d20(v), mode)}><span>{k}</span><b>{sg(v)}</b></button>{/each}
    </div>
    <button class="roll" onclick={() => onroll('Инициатива', d20(h.initBonus ?? 0), mode)}>Инициатива {sg(h.initBonus ?? 0)}</button>
  {:else}
    <p class="muted small">Умения и спасителни хвърляния: внеси героя от D&amp;D Beyond (раздел „Група“ → „Внеси от D&amp;D Beyond“).</p>
  {/if}

  <h3>Снаряжение</h3>
  <ul class="inv">
    {#each h.inventory as it, i (it.name)}
      <li>
        <label class="eqc" title="В ръка / облечено"><input type="checkbox" checked={!!it.equipped} onchange={(e) => equip(i, e.currentTarget.checked)} aria-label="{it.name} в ръка" /></label>
        <span class="nm">{#if it.note}<a href={noteHref(it.note)} title="Правилата в SRD">{it.name}</a>{:else}{it.name} <span class="muted" title="Няма бележка в трезора">·</span>{/if}</span>
        {#if isConsumable(vault, it.note)}<button class="mini use" onclick={() => onuse(`Използвам ${it.name}.`)}>Използвай</button>{/if}
        <button class="mini" onclick={() => qty(it.name, -1)} aria-label="Едно по-малко {it.name}">−</button>
        <span class="q">{it.qty}</span>
        <button class="mini" onclick={() => qty(it.name, 1)} aria-label="Още едно {it.name}">+</button>
      </li>
    {:else}
      <li class="muted small">Празно.</li>
    {/each}
  </ul>
  <form class="add" onsubmit={(e) => { e.preventDefault(); addItem(q) }}>
    <input bind:value={q} placeholder="+ предмет: Potion of Healing, Rope…" aria-label="Нов предмет" />
    <input class="n" type="number" min="1" bind:value={addQty} aria-label="Брой" />
    <button class="btn">Добави</button>
  </form>
  {#if hits.length}
    <ul class="hits">{#each hits as n (n.path)}<li><button onclick={() => addItem(n.name, n.path)}><b>{n.name}</b><span>{n.folder.split('/').slice(-2).join(' / ')}</span></button></li>{/each}</ul>
  {/if}

  <h3>Пари</h3>
  <div class="coins">
    {#each COINS as k (k)}<label>{k.toUpperCase()}<input type="number" min="0" value={h.money[k]} onchange={(e) => coin(k, +e.currentTarget.value)} /></label>{/each}
  </div>
</section>

<style>
  h3 { font: 700 15px var(--sc); color: var(--gold); margin: 12px 0 6px; }
  .mode { display: flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  .mode button { flex: 1; min-height: 32px; background: var(--bg); border: 0; border-right: 1px solid var(--line); font-size: 13px; color: var(--ink-2); }
  .mode button:last-child { border-right: 0; }
  .mode button.on { background: #4a3a17; color: var(--gold); font-weight: 700; }
  .atk, .inv, .hits { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .atk li { border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; background: var(--bg); display: grid; gap: 4px; }
  .an { display: flex; gap: 6px; align-items: center; }
  .eq { color: #4fb07c; font-size: 10px; }
  .ab { display: flex; gap: 6px; flex-wrap: wrap; }
  .roll { min-height: 30px; padding: 0 10px; border-radius: 7px; background: var(--bg-3); border: 1px solid #5a4a22; color: var(--ink); font-size: 13px; }
  .roll:hover { border-color: var(--gold); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-bottom: 6px; }
  .grid.six { grid-template-columns: repeat(3, 1fr); }
  .sk { display: flex; justify-content: space-between; gap: 6px; text-align: left; }
  .sk span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .inv li { display: flex; align-items: center; gap: 5px; padding: 3px 0; border-bottom: 1px solid var(--line); }
  .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .q { min-width: 22px; text-align: center; font-variant-numeric: tabular-nums; }
  .eqc input { width: 16px; height: 16px; }
  .mini { min-width: 26px; height: 26px; border-radius: 6px; background: var(--bg-3); border: 1px solid var(--line); color: var(--ink); font-size: 13px; }
  .mini.use { padding: 0 8px; border-color: #2f5a42; }
  .add { display: flex; gap: 4px; margin-top: 6px; }
  .add input { flex: 1; min-height: 34px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 8px; }
  .add .n { flex: none; width: 56px; }
  .hits { margin-top: 4px; }
  .hits button { width: 100%; text-align: left; display: grid; background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; padding: 5px 9px; }
  .hits span { font-size: 12px; color: var(--ink-3); }
  .coins { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; }
  .coins label { display: grid; font-size: 11px; color: var(--ink-3); text-align: center; }
  .coins input { min-height: 30px; width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; text-align: center; }
  .ov { display: flex; gap: 4px; margin-top: 4px; }
  .ov input { min-height: 28px; width: 70px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 6px; }
  .ov input[name='dmg'] { flex: 1; }
  .small { font-size: 12px; margin: 0; }
</style>

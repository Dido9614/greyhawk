<script lang="ts">
  import { addLog, endTurn, newTokenId, setTokenHp, type Token, type TokenKind } from '../../lib/game/state'
  import type { GameStore } from '../../lib/game/store.svelte'
  import { noteHref } from '../../lib/vault/render'

  let { store, selected = $bindable(), oncenter, spawnCell }: { store: GameStore; selected: string | null; oncenter: (t: Token) => void; spawnCell: () => [number, number] } = $props()

  const KIND: Record<TokenKind, string> = { pc: 'Герой', foe: 'Враг', ally: 'Съюзник', npc: 'NPC' }
  const COLORS: Record<TokenKind, string> = { pc: '#4f9cf0', foe: '#d94a3d', ally: '#4fb07c', npc: '#c9a24a' }
  const order: TokenKind[] = ['pc', 'ally', 'npc', 'foe']
  const tokens = $derived([...store.game.battle.tokens].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'bg')))

  let confirmDel = $state<string | null>(null)

  function hp(t: Token, v: number) {
    setTokenHp(store.game, t.id, v)
    store.changed()
  }
  function cond(t: Token, v: string) {
    const tok = store.game.battle.tokens.find((k) => k.id === t.id)!
    tok.cond = v.slice(0, 120)
    store.changed()
  }
  function del(t: Token) {
    if (confirmDel !== t.id) {
      confirmDel = t.id
      return
    }
    store.game.battle.tokens = store.game.battle.tokens.filter((k) => k.id !== t.id)
    addLog(store.game, `${t.name} е махнат от картата`)
    confirmDel = null
    if (selected === t.id) selected = null
    store.changed()
  }
  function done(t: Token) {
    endTurn(store.game, t.id)
    store.changed()
  }
  function toggleHidden(t: Token) {
    const tok = store.game.battle.tokens.find((k) => k.id === t.id)!
    tok.hidden = !tok.hidden || undefined
    store.changed()
  }

  // New token form
  let name = $state('')
  let kind = $state<TokenKind>('foe')
  let size = $state(1)
  let maxHp = $state(10)
  let speed = $state(30)
  let count = $state(1)
  let initBonus = $state(0)
  let err = $state('')

  function add(e: SubmitEvent) {
    e.preventDefault()
    const n = name.trim()
    if (!n) {
      err = 'Напиши име.'
      return
    }
    err = ''
    const [cx, cy] = spawnCell()
    const many = Math.max(1, Math.min(12, Math.round(count)))
    for (let i = 0; i < many; i++) {
      const nm = many > 1 ? `${n} ${i + 1}` : n
      const id = newTokenId(store.game, nm)
      store.game.battle.tokens.push({ id, name: nm, kind, x: cx + i, y: cy, size, hp: maxHp, maxHp, speed, moved: 0, cond: '', color: COLORS[kind], ...(initBonus ? { initBonus } : {}) })
      selected = id
    }
    addLog(store.game, many > 1 ? `${many} × ${n} се появяват` : `${n} се появява`)
    name = ''
    count = 1
    store.changed()
  }
</script>

<section>
  <h3>Жетони</h3>
  {#if !tokens.length}<p class="muted">Няма жетони. Добави отдолу.</p>{/if}
  <ul>
    {#each tokens as t (t.id)}
      {@const left = t.speed - t.moved}
      <li class:sel={selected === t.id} class:out={t.hp <= 0}>
        <div class="top">
          <button class="dot" style="background:{t.color ?? COLORS[t.kind]}" aria-label="Покажи {t.name} на картата" onclick={() => { selected = t.id; oncenter(t) }}></button>
          <button class="nm" onclick={() => { selected = t.id; oncenter(t) }}>{t.name}</button>
          {#if t.stat}<a class="mini stat" href={noteHref(t.stat)} title="Статблок: {t.stat.split('/').pop()?.replace(/\.md$/, '')}" aria-label="Статблок на {t.name}">📖</a>{/if}
          <span class="mv" class:over={left < 0}>{t.moved}/{t.speed} ф.</span>
        </div>
        <div class="row">
          <button class="mini" aria-label="−1 HP" onclick={() => hp(t, t.hp - 1)}>−</button>
          <input type="number" value={t.hp} aria-label="HP на {t.name}" onchange={(e) => hp(t, +e.currentTarget.value)} />
          <span class="muted">/ {t.maxHp}</span>
          <button class="mini" aria-label="+1 HP" onclick={() => hp(t, t.hp + 1)}>+</button>
          <button class="mini wide" onclick={() => done(t)} title="Нулира движението">Край на хода</button>
          <button class="mini" onclick={() => toggleHidden(t)} title={t.hidden ? 'Покажи' : 'Скрий (още не е видян)'} aria-label="Скрит">{t.hidden ? '◌' : '●'}</button>
          <button class="mini" class:warn={confirmDel === t.id} onclick={() => del(t)} aria-label="Махни {t.name}">{confirmDel === t.id ? '?' : '✕'}</button>
        </div>
        <input class="cond" value={t.cond} placeholder="състояния: сграбчен, повален…" aria-label="Състояния на {t.name}" onchange={(e) => cond(t, e.currentTarget.value)} />
      </li>
    {/each}
  </ul>

  <form onsubmit={add}>
    <input class="full" bind:value={name} placeholder="Гоблин" aria-label="Име на новия жетон" oninput={() => (err = '')} />
    <select bind:value={kind} aria-label="Вид">{#each Object.entries(KIND) as [k, v]}<option value={k}>{v}</option>{/each}</select>
    <select bind:value={size} aria-label="Размер"><option value={1}>Среден</option><option value={2}>Голям</option><option value={3}>Огромен</option><option value={4}>Грамаден</option></select>
    <label>HP <input type="number" min="1" bind:value={maxHp} /></label>
    <label>Скорост <input type="number" min="0" step="5" bind:value={speed} /></label>
    <label>Брой <input type="number" min="1" max="12" bind:value={count} /></label>
    <label>Бонус иниц. <input type="number" bind:value={initBonus} /></label>
    <button class="btn primary">Добави</button>
    {#if err}<p class="err full" role="alert">{err}</p>{/if}
  </form>
</section>

<style>
  h3 { font: 700 17px var(--sc); color: var(--gold); margin: 0 0 8px; }
  ul { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 6px; }
  li { border: 1px solid var(--line); border-radius: 10px; padding: 8px; display: grid; gap: 6px; background: var(--bg); }
  li.sel { border-color: var(--gold); }
  li.out { opacity: .6; }
  .top { display: flex; align-items: center; gap: 8px; }
  .dot { width: 16px; height: 16px; border-radius: 50%; border: 0; flex: none; }
  .nm { flex: 1; text-align: left; background: none; border: 0; font-weight: 700; padding: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mv { font-size: 13px; color: var(--ink-3); }
  .mv.over { color: #f0806a; }
  .row { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; font-size: 14px; }
  .row input { width: 56px; min-height: 30px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 6px; }
  .mini { min-width: 30px; height: 30px; border-radius: 6px; background: var(--bg-3); border: 1px solid var(--line); font-size: 13px; }
  .mini.wide { padding: 0 8px; margin-left: auto; }
  .mini.warn { background: #7a3028; }
  .cond { min-height: 30px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 8px; font-size: 14px; }
  form { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  form .full { grid-column: 1 / -1; }
  form input, form select { min-height: 36px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 8px; width: 100%; }
  form label { display: grid; gap: 2px; font-size: 12px; color: var(--ink-3); }
  form .btn { align-self: end; }
  .err { color: #f0a08a; margin: 0; font-size: 13px; }
  .stat { display: inline-grid; place-items: center; text-decoration: none; }
</style>

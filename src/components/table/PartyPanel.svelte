<script lang="ts">
  import { app } from '../../lib/app.svelte'
  import { addCompanion, removeCompanion, setCompanionHp, type Companion } from '../../lib/game/state'
  import type { GameStore } from '../../lib/game/store.svelte'
  import { noteHref } from '../../lib/vault/render'
  import { searchNotes, statNumbers } from '../../lib/game/srd'

  let { store, oncenter }: { store: GameStore; oncenter: (id: string) => void } = $props()

  const vault = $derived(app.vault!)
  const party = $derived(store.game.party)

  function hp(m: Companion, v: number) {
    setCompanionHp(store.game, m.id, v)
    store.changed()
  }
  function cond(m: Companion, v: string) {
    const c = store.game.party.find((x) => x.id === m.id)!
    c.cond = v.slice(0, 120)
    const t = store.game.battle.tokens.find((k) => k.id === m.id)
    if (t) t.cond = c.cond
    store.changed()
  }
  let confirm = $state<string | null>(null)
  function remove(m: Companion) {
    if (confirm !== m.id) {
      confirm = m.id
      return
    }
    removeCompanion(store.game, m.id)
    confirm = null
    store.changed()
  }
  function show(m: Companion) {
    if (!store.game.battle.tokens.some((t) => t.id === m.id)) {
      const hero = store.game.battle.tokens.find((t) => t.kind === 'pc')
      store.game.battle.tokens.push({ id: m.id, name: m.name, kind: 'ally', x: (hero?.x ?? 0) + 1, y: hero?.y ?? 0, size: 1, hp: m.hp, maxHp: m.maxHp, speed: 30, moved: 0, cond: m.cond, color: '#4fb07c' })
      store.changed()
    }
    oncenter(m.id)
  }

  const BOND = ['враждебен', 'недоверчив', 'хладен', 'неутрален', 'дружелюбен', 'доверява ти се', 'предан']
  const bondText = (b = 0) => `${b > 0 ? '+' : ''}${b} ${BOND[b + 3]}`
  function bond(m: Companion, d: number) {
    const c = store.game.party.find((x) => x.id === m.id)!
    c.bond = Math.max(-3, Math.min(3, (c.bond ?? 0) + d))
    store.changed()
  }
  // Statblock for a companion: search among the creature notes.
  let statFor = $state<string | null>(null)
  let sq = $state('')
  const shits = $derived(statFor && sq.trim().length > 1 ? searchNotes(vault, sq, 'creature', 6) : [])
  function setStat(m: Companion, path: string | null) {
    const c = store.game.party.find((x) => x.id === m.id)!
    const t = store.game.battle.tokens.find((k) => k.id === m.id)
    if (path) {
      c.stat = path
      const s = statNumbers(vault, path)
      if (t) {
        t.stat = path
        if (typeof s.init === 'number') t.initBonus = s.init
      }
    } else {
      delete c.stat
      if (t) delete t.stat
    }
    statFor = null
    sq = ''
    store.changed()
  }

  // ---- Add a companion ----
  let q = $state('')
  let note = $state<string | null>(null)
  let name = $state('')
  let role = $state('')
  let maxHp = $state(12)
  let ac = $state(12)
  let err = $state('')
  const hits = $derived(
    q.trim().length > 1 && !note
      ? vault
          .find(q, 20)
          .sort((a, b) => Number(/Персонаж/i.test(b.folder)) - Number(/Персонаж/i.test(a.folder)))
          .slice(0, 6)
      : [],
  )

  /** Picks HP, AC and a short role out of an NPC note, when they are written there. */
  function pickNote(path: string) {
    const n = vault.notes.get(path)
    if (!n) return
    note = path
    name = n.title.replace(/\s*\(.*\)$/, '')
    q = n.title
    const text = n.body
    const num = (re: RegExp) => {
      const m = re.exec(text)
      return m ? Number(m[1]) : null
    }
    maxHp = num(/(?:HP|Hit Points|Точки живот|Жизнени точки)\**\s*[:：]?\**\s*(\d+)/i) ?? maxHp
    ac = num(/(?:AC|Armor Class|Клас на бронята|КБ)\**\s*[:：]?\**\s*(\d+)/i) ?? ac
    const fm = n.frontmatter
    const parts = ['раса', 'вид', 'race', 'клас', 'class', 'роля', 'професия'].map((k) => fm[k]).filter((v) => typeof v === 'string') as string[]
    role = parts.join(', ')
  }
  function clearNote() {
    note = null
    q = ''
  }
  function add(e: SubmitEvent) {
    e.preventDefault()
    const nm = (name || q).trim()
    if (!nm) {
      err = 'Напиши име или избери NPC от трезора.'
      return
    }
    if (party.some((m) => m.name === nm)) {
      err = `${nm} вече е в групата.`
      return
    }
    err = ''
    const m = addCompanion(store.game, { name: nm, role, hp: maxHp, maxHp, ac, note: note ?? undefined })
    store.changed()
    oncenter(m.id)
    q = ''
    note = null
    name = ''
    role = ''
  }
</script>

<section>
  <h3>Спътници</h3>
  {#if !party.length}<p class="muted small">Никой не пътува с {store.game.hero.name} засега. Добави NPC отдолу, или ДМ-ът ще го направи, когато някой се присъедини.</p>{/if}
  <ul class="party">
    {#each party as m (m.id)}
      {@const pct = Math.max(0, Math.min(1, m.hp / Math.max(1, m.maxHp)))}
      <li class:out={m.hp <= 0}>
        <div class="top">
          <span class="av" aria-hidden="true">{m.name.slice(0, 2)}</span>
          <div class="who">
            <b>{m.name}</b>
            <span>{m.role || 'спътник'} · AC {m.ac}</span>
          </div>
          {#if m.note}<a class="mini" href={noteHref(m.note)} title="Бележката в трезора">📖</a>{/if}
          <button class="mini" onclick={() => show(m)} title="Покажи на картата" aria-label="Покажи {m.name} на картата">◎</button>
          <button class="mini" class:warn={confirm === m.id} onclick={() => remove(m)} aria-label="Махни {m.name} от групата">{confirm === m.id ? '?' : '✕'}</button>
        </div>
        <div class="bar"><i style="width:{pct * 100}%;background:{pct > 0.5 ? '#4fb07c' : pct > 0.25 ? '#e0b040' : '#d94a3d'}"></i><span>{m.hp}/{m.maxHp} HP</span></div>
        <div class="row">
          <button class="mini" onclick={() => hp(m, m.hp - 1)} aria-label="−1 HP">−</button>
          <input type="number" value={m.hp} aria-label="HP на {m.name}" onchange={(e) => hp(m, +e.currentTarget.value)} />
          <button class="mini" onclick={() => hp(m, m.hp + 1)} aria-label="+1 HP">+</button>
          <input class="cond" value={m.cond} placeholder="състояния" aria-label="Състояния на {m.name}" onchange={(e) => cond(m, e.currentTarget.value)} />
        </div>
        <div class="bond" title={m.bondNote ?? ''}>
          <span class="bl">Отношение</span>
          <span class="pips" aria-label="Отношение {bondText(m.bond)}">{#each [-3, -2, -1, 0, 1, 2, 3] as v (v)}<i class:neg={v < 0 && v >= (m.bond ?? 0)} class:pos={v > 0 && v <= (m.bond ?? 0)} class:zero={v === 0}></i>{/each}</span>
          <b class:bad={(m.bond ?? 0) < 0} class:good={(m.bond ?? 0) > 0}>{bondText(m.bond)}</b>
          <button class="mini s" onclick={() => bond(m, -1)} aria-label="По-лошо отношение">−</button>
          <button class="mini s" onclick={() => bond(m, 1)} aria-label="По-добро отношение">+</button>
        </div>
        {#if m.bondNote}<p class="why">{m.bondNote}</p>{/if}
        <div class="stat">
          {#if m.stat}
            <span>Статблок: <a href={noteHref(m.stat)}>{vault.notes.get(m.stat)?.title ?? m.stat}</a></span>
            <button class="link" onclick={() => setStat(m, null)}>махни</button>
          {:else if statFor !== m.id}
            <button class="link" onclick={() => { statFor = m.id; sq = '' }}>+ статблок за бой (SRD)</button>
          {/if}
          {#if statFor === m.id}
            <input bind:value={sq} placeholder="Guard, Veteran, Priest…" aria-label="Статблок" />
            {#each shits as n (n.path)}<button class="hit" onclick={() => setStat(m, n.path)}><b>{n.name}</b> <span>{n.folder.split('/').pop()}</span></button>{/each}
          {/if}
        </div>
      </li>
    {/each}
  </ul>

  <form class="add" onsubmit={add}>
    <div class="lbl">Добави в групата</div>
    <div class="search">
      <input bind:value={q} placeholder="NPC от трезора или ново име: Иселда, Добс…" aria-label="NPC за групата" oninput={() => { err = ''; name = '' }} readonly={!!note} />
      {#if note}<button type="button" class="mini" onclick={clearNote} aria-label="Избери друг">✕</button>{/if}
    </div>
    {#if hits.length}
      <ul class="hits">
        {#each hits as h (h.id)}<li><button type="button" onclick={() => pickNote(h.id)}><b>{h.title}</b><span>{h.folder.replace(/(^|\/)\d+\.\s*/g, '$1')}</span></button></li>{/each}
      </ul>
    {/if}
    {#if note}<p class="muted small">Бележката „{vault.notes.get(note)?.title}“ ще отива при ДМ-а с всеки ход.</p>{/if}
    <input bind:value={role} placeholder="роля: човек, бард" aria-label="Роля" />
    <div class="nums">
      <label>HP <input type="number" min="1" bind:value={maxHp} /></label>
      <label>AC <input type="number" min="1" bind:value={ac} /></label>
      <button class="btn primary">Добави</button>
    </div>
    {#if err}<p class="err" role="alert">{err}</p>{/if}
  </form>
</section>

<style>
  h3 { font: 700 16px var(--sc); color: var(--gold); margin: 0 0 6px; }
  .party { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 8px; }
  .party li { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; background: var(--bg); display: grid; gap: 6px; }
  .party li.out { opacity: .55; }
  .top { display: flex; align-items: center; gap: 8px; }
  .av { width: 34px; height: 34px; border-radius: 50%; background: #3c8a5f; color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 13px; flex: none; }
  .who { flex: 1; display: grid; line-height: 1.25; overflow: hidden; }
  .who b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .who span { font-size: 12px; color: var(--ink-3); }
  .bar { position: relative; height: 18px; border-radius: 6px; background: #2b1d1d; overflow: hidden; }
  .bar i { position: absolute; inset: 0 auto 0 0; }
  .bar span { position: relative; display: grid; place-items: center; height: 100%; font-size: 12px; font-weight: 700; text-shadow: 0 1px 2px #000; }
  .row { display: flex; gap: 4px; align-items: center; }
  .row input { min-height: 30px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 6px; width: 56px; }
  .row .cond { flex: 1; width: auto; }
  .mini { min-width: 30px; height: 30px; border-radius: 6px; background: var(--bg-3); border: 1px solid var(--line); display: inline-grid; place-items: center; text-decoration: none; color: var(--ink); font-size: 13px; }
  .mini.warn { background: #7a3028; }
  .bond { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .bl { color: var(--ink-3); }
  .pips { display: inline-flex; gap: 2px; }
  .pips i { width: 9px; height: 9px; border-radius: 2px; background: #2c2a26; }
  .pips i.zero { background: #4a4740; }
  .pips i.neg { background: #c0503f; }
  .pips i.pos { background: #4fb07c; }
  .bond b { flex: 1; font-weight: 600; }
  .bond b.bad { color: #f0a08a; }
  .bond b.good { color: #8fd6a8; }
  .mini.s { min-width: 24px; height: 24px; }
  .why { margin: 0; font-size: 12px; color: var(--ink-3); font-style: italic; }
  .stat { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 12px; color: var(--ink-2); }
  .stat input { width: 100%; min-height: 30px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 6px; padding: 0 8px; }
  .stat .hit { width: 100%; text-align: left; background: var(--bg-3); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
  .stat .hit span { color: var(--ink-3); }
  .link { background: none; border: 0; padding: 0; color: var(--gold); text-decoration: underline; font-size: 12px; cursor: pointer; }
  .add { display: grid; gap: 6px; border-top: 1px solid var(--line); padding-top: 10px; }
  .lbl { font-size: 13px; font-weight: 600; color: var(--ink-2); }
  .search { display: flex; gap: 4px; }
  .search input { flex: 1; }
  .add input { min-height: 36px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; font-size: 15px; }
  .nums { display: flex; gap: 8px; align-items: end; }
  .nums label { display: grid; font-size: 12px; color: var(--ink-3); }
  .nums input { width: 70px; }
  .nums .btn { margin-left: auto; }
  .hits { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .hits button { width: 100%; text-align: left; display: grid; background: var(--bg-3); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
  .hits span { font-size: 12px; color: var(--ink-3); }
  .small { font-size: 13px; margin: 0; }
  .err { color: #f0a08a; margin: 0; font-size: 13px; }
</style>

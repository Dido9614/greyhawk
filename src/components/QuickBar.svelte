<script lang="ts">
  import { app } from '../lib/app.svelte'
  import type { Mode } from '../lib/game/dice'
  import { addLog } from '../lib/game/state'
  import { attacksOf, spellInfo } from '../lib/game/srd'
  import { canCast, castSpell, combatFeatures } from '../lib/game/spells'
  import type { GameStore } from '../lib/game/store.svelte'

  let { store, onroll, onuse, onnote }: { store: GameStore; onroll: (label: string, formula: string, mode: Mode) => void; onuse: (text: string) => void; onnote: (path: string) => void } = $props()

  const vault = $derived(app.vault!)
  const h = $derived(store.game.hero)
  let mode = $state<Mode>(undefined)
  const sg = (n: number) => (n >= 0 ? '+' + n : String(n))
  const attacks = $derived(attacksOf(h, vault).filter((a) => a.hit !== null).slice(0, 3))
  const spells = $derived(
    (h.spells ?? [])
      .map((sp) => ({ sp, info: sp.note ? spellInfo(vault, sp.note, h.level ?? 1) : null }))
      .filter((x) => x.info && (x.info.attack || x.info.dmg || x.info.save || x.info.heal))
      .slice(0, 4),
  )
  const feats = $derived(combatFeatures(h).slice(0, 4))

  function cast(i: number) {
    const { sp } = spells[i]
    const r = castSpell(store.game, vault, sp)
    if (!r) return
    store.changed()
    if (r.note) onnote(r.note)
    onuse(r.text)
  }
  function useFeature(name: string) {
    const r = store.game.hero.resources.find((x) => x.name === name)
    if (!r || r.cur <= 0) return
    r.cur -= 1
    addLog(store.game, `${h.name} използва ${name}`)
    store.changed()
    onuse(`Използвам ${name}.`)
  }
</script>

<div class="qb" role="toolbar" aria-label="Бързи действия в боя">
  <div class="mode" role="radiogroup" aria-label="Режим">
    {#each [[undefined, 'норм.'], ['adv', '↑ предим.'], ['dis', '↓ неизг.']] as [m, label] (label)}
      <button role="radio" aria-checked={mode === m} class:on={mode === m} onclick={() => (mode = m as Mode)}>{label}</button>
    {/each}
  </div>
  {#each attacks as a (a.name)}
    <span class="grp">
      <button class="act atk" onclick={() => onroll(`Атака с ${a.name}`, 'd20' + sg(a.hit!), mode)} title={a.note}>⚔ {a.name} {sg(a.hit!)}</button>
      {#if a.dmg}<button class="act dmg" onclick={() => onroll(`Щета с ${a.name}`, a.dmg!.split(' ')[0], undefined)} title="Щета {a.dmg}">{a.dmg.split(' ')[0]}</button>{/if}
    </span>
  {/each}
  {#each spells as { sp, info }, i (sp.name)}
    <span class="grp">
      <button class="act sp" onclick={() => cast(i)} disabled={!canCast(h, sp)} title="Направи {sp.name}">✦ {sp.name}</button>
      {#if info?.attack}<button class="act dmg" onclick={() => onroll(`Атака със заклинание ${sp.name}`, 'd20' + sg(h.spellAttack ?? 0), mode)}>{sg(h.spellAttack ?? 0)}</button>{/if}
      {#if info?.dmg}<button class="act dmg" onclick={() => onroll(`Щета от ${sp.name}`, info.dmg!, undefined)}>{info.dmg}</button>{/if}
    </span>
  {/each}
  {#each feats as r (r.name)}
    <button class="act ft" onclick={() => useFeature(r.name)} disabled={r.cur <= 0} title="{r.cur}/{r.max}">{r.name} <small>{r.cur}/{r.max}</small></button>
  {/each}
</div>

<style>
  .qb { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 8px; border: 1px solid #5a3a22; background: #1d1510; border-radius: 10px; }
  .mode { display: flex; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; }
  .mode button { background: var(--bg); border: 0; border-right: 1px solid var(--line); font-size: 12px; padding: 0 7px; min-height: 30px; color: var(--ink-2); }
  .mode button:last-child { border-right: 0; }
  .mode button.on { background: #4a3a17; color: var(--gold); font-weight: 700; }
  .grp { display: inline-flex; }
  .grp > :first-child { border-radius: 7px 0 0 7px; }
  .grp > :last-child { border-radius: 0 7px 7px 0; }
  .grp > :only-child { border-radius: 7px; }
  .grp > :not(:first-child) { border-left: 0; }
  .act { min-height: 30px; padding: 0 9px; background: var(--bg-3); border: 1px solid #6b4a26; color: var(--ink); font-size: 13px; border-radius: 7px; white-space: nowrap; }
  .act:hover:not(:disabled) { border-color: var(--gold); }
  .act:disabled { opacity: .4; }
  .act.sp { border-color: #4a5aa0; }
  .act.dmg { color: var(--ink-2); }
  .act.ft { border-color: #2f5a42; }
  .act small { color: var(--ink-3); }
</style>

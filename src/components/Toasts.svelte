<script lang="ts">
  import { toasts } from '../lib/toast.svelte'
  const ICON = { xp: '★', level: '⬆', clue: '✦', bond: '♥', rep: '⚑', item: '◆', info: '•' }
</script>

<div class="toasts" aria-live="polite">
  {#each toasts.list as t (t.id)}
    <button class="toast k-{t.kind}" onclick={() => toasts.drop(t.id)} title="Скрий"><span>{ICON[t.kind]}</span>{t.text}</button>
  {/each}
</div>

<style>
  .toasts { position: fixed; z-index: 60; right: 16px; top: 16px; display: grid; gap: 8px; justify-items: end; pointer-events: none; }
  .toast { pointer-events: auto; display: flex; gap: 10px; align-items: center; max-width: 360px; text-align: left; background: #1d1a14; color: var(--ink); border: 1px solid #6b5426; border-left: 4px solid var(--gold); border-radius: 10px; padding: 10px 14px; box-shadow: 0 8px 24px rgba(0, 0, 0, .5); font-size: 14px; animation: in .25s ease-out; }
  .toast span { font-size: 16px; color: var(--gold); }
  .k-xp { border-left-color: #e0b040; } .k-level { border-left-color: #8fe3a8; } .k-clue { border-left-color: #7fb2e8; }
  .k-bond { border-left-color: #e07a9a; } .k-rep { border-left-color: #c08a3a; } .k-item { border-left-color: #4fb07c; }
  @keyframes in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
</style>

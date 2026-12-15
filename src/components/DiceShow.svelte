<script lang="ts">
  import { prefs } from '../lib/prefs.svelte'
  /** A roll result that tumbles for a moment before it settles (d20 shape). */
  let { total, sides = 20, crit = false, fumble = false, size = 58 }: { total: number; sides?: number; crit?: boolean; fumble?: boolean; size?: number } = $props()
  let shown = $state(0)
  let rolling = $state(false)
  $effect(() => {
    const t = total
    if (!prefs.dice) {
      shown = t
      return
    }
    rolling = true
    let n = 0
    const id = setInterval(() => {
      shown = 1 + Math.floor(Math.random() * Math.max(sides, 6))
      if (++n >= 14) {
        clearInterval(id)
        shown = t
        rolling = false
      }
    }, 55)
    return () => clearInterval(id)
  })
</script>

<span class="die" style="width:{size}px;height:{size}px" class:rolling class:crit={!rolling && crit} class:fum={!rolling && fumble} aria-live="polite" aria-label="Резултат {total}">
  <svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="50,3 93,27 93,73 50,97 7,73 7,27" /><polygon class="in" points="50,22 76,66 24,66" /></svg>
  <b style="font-size:{Math.round(size * 0.38)}px">{shown}</b>
</span>

<style>
  .die { position: relative; display: inline-grid; place-items: center; width: 58px; height: 58px; }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  polygon { fill: #2a2114; stroke: var(--gold); stroke-width: 3; }
  .in { fill: none; stroke: #6b5426; stroke-width: 2; }
  b { position: relative; font-family: var(--sc); font-weight: 700; color: var(--gold); }
  .rolling { animation: tumble .78s cubic-bezier(.2, .7, .3, 1); }
  .rolling b { color: var(--ink-2); }
  .crit polygon { stroke: #8fe3a8; } .crit b { color: #8fe3a8; }
  .fum polygon { stroke: #f0806a; } .fum b { color: #f0806a; }
  @keyframes tumble {
    0% { transform: translateY(-30px) rotate(-200deg) scale(.6); }
    45% { transform: translateY(6px) rotate(150deg) scale(1.12); }
    70% { transform: translateY(-4px) rotate(330deg) scale(.96); }
    100% { transform: none; }
  }
  @media (prefers-reduced-motion: reduce) { .rolling { animation-duration: .2s; } }
</style>

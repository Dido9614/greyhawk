<script lang="ts">
  import { app } from '../lib/app.svelte'
  import { noteHref } from '../lib/vault/render'

  let { q }: { q: string } = $props()
  const vault = $derived(app.vault!)
  const hits = $derived(vault.find(q, 100))

  function snippet(path: string): string {
    const body = vault.notes.get(path)?.body ?? ''
    const text = body.replace(/```[\s\S]*?```/g, ' ').replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[#>*_`|-]+/g, ' ').replace(/\s+/g, ' ')
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const low = text.toLowerCase()
    const i = Math.max(0, Math.min(...words.map((w) => { const k = low.indexOf(w); return k < 0 ? Infinity : k })) - 80)
    return Number.isFinite(i) ? (i > 0 ? '…' : '') + text.slice(i, i + 220) + '…' : text.slice(0, 220)
  }
</script>

<div class="wrap">
  <h1>Търсене: „{q}“</h1>
  <p class="muted">{hits.length} резултата</p>
  <ol>
    {#each hits as h (h.id)}
      <li>
        <a href={noteHref(h.id)}>{h.title}</a>
        <span class="f">{h.folder.replace(/(^|\/)\d+\.\s*/g, '$1').replace(/\//g, ' › ')}</span>
        <p>{snippet(h.id)}</p>
      </li>
    {/each}
  </ol>
</div>

<style>
  .wrap { max-width: 860px; margin: 0 auto; padding: 24px clamp(16px, 4vw, 40px) 64px; }
  h1 { font: 700 30px var(--sc); color: var(--gold); margin: 0; }
  ol { list-style: none; padding: 0; display: grid; gap: 4px; }
  li { padding: 12px 0; border-bottom: 1px solid var(--line); }
  a { font: 700 19px var(--sc); text-decoration: none; }
  .f { display: block; font-size: 13px; color: var(--ink-3); }
  p { margin: 4px 0 0; color: var(--ink-2); font-size: 15px; }
</style>

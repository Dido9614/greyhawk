<script lang="ts">
  import { SvelteSet } from 'svelte/reactivity'
  import { app, go } from '../lib/app.svelte'
  import { buildTree } from '../lib/tree'
  import { noteHref } from '../lib/vault/render'
  import Tree from './Tree.svelte'

  let { onnavigate }: { onnavigate?: () => void } = $props()

  const vault = $derived(app.vault!)
  const tree = $derived(buildTree(vault.notes.values()))
  const current = $derived(app.route.name === 'note' ? app.route.path : undefined)
  const open = new SvelteSet<string>()

  // Open the folders leading to the current note.
  $effect(() => {
    if (!current) return
    const parts = current.split('/').slice(0, -1)
    let acc = ''
    for (const p of parts) {
      acc = acc ? `${acc}/${p}` : p
      open.add(acc)
    }
  })

  let q = $state('')
  const hits = $derived(q.trim().length > 1 ? vault.find(q, 12) : [])

  function submit(e: SubmitEvent) {
    e.preventDefault()
    if (q.trim()) go('/search/' + encodeURIComponent(q.trim()))
    onnavigate?.()
  }
</script>

<nav aria-label="Трезор">
  <form class="search" onsubmit={submit} role="search">
    <input type="search" bind:value={q} placeholder="Търси: Иуз, Нулб, Хейронеус…" aria-label="Търсене в трезора" />
  </form>
  {#if hits.length}
    <ul class="hits" aria-label="Резултати">
      {#each hits as h (h.id)}
        <li><a href={noteHref(h.id)} onclick={() => { q = ''; onnavigate?.() }}><b>{h.title}</b><span>{h.folder.replace(/(^|\/)\d+\.\s*/g, '$1')}</span></a></li>
      {/each}
      <li><a class="all" href={'#/search/' + encodeURIComponent(q.trim())}>Всички резултати →</a></li>
    </ul>
  {/if}

  <div class="quick">
    <a href="#/" class:cur={app.route.name === 'home'}>Начало</a>
    <a href="#/table" class:cur={app.route.name === 'table'}>Маса</a>
    <a href="#/turn" class:cur={app.route.name === 'turn'}>Игра</a>
    <a href="#/maps" class:cur={app.route.name === 'maps'}>Карти</a>
    <a href="#/book" class:cur={app.route.name === 'book'}>Хроника</a>
    <a href="#/settings" class:cur={app.route.name === 'settings'}>Настройки</a>
  </div>

  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="tree-wrap" onclick={(e) => (e.target as HTMLElement).closest('a') && onnavigate?.()}>
    <Tree folder={tree} {current} {open} />
  </div>
</nav>

<style>
  nav { display: flex; flex-direction: column; gap: 10px; padding: 12px 8px 24px; }
  .search input { width: 100%; min-height: 42px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 0 12px; font-size: 16px; }
  .hits { list-style: none; margin: 0; padding: 4px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
  .hits a { display: grid; padding: 6px 8px; border-radius: 6px; text-decoration: none; color: var(--ink); }
  .hits a:hover { background: var(--bg-3); }
  .hits b { font-weight: 600; }
  .hits span { font-size: 12px; color: var(--ink-3); }
  .hits .all { color: var(--gold); font-size: 14px; }
  .quick { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 0 4px; }
  .quick a { flex: 1; text-align: center; padding: 8px; border-radius: 8px; background: var(--bg-3); color: var(--ink); text-decoration: none; font-weight: 600; }
  .quick a.cur { background: #3a2f1c; color: var(--gold); }
</style>

<script lang="ts">
  import { app } from '../lib/app.svelte'

  let { onpick, onclose, current }: { onpick: (path: string | null) => void; onclose: () => void; current: string | null } = $props()

  const vault = $derived(app.vault!)
  const recent = $derived((app.game?.game.recentMaps ?? []).filter((p) => vault.files.some((f) => f.path === p)))
  const all = $derived(vault.images())
  const folders = $derived([...new Set(all.map((f) => f.path.slice(0, f.path.lastIndexOf('/'))))].sort((a, b) => a.localeCompare(b, 'bg', { numeric: true })))

  let q = $state('')
  let folder = $state('')
  const LIMIT = 60
  const hits = $derived.by(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return all.filter((f) => (!folder || f.path.startsWith(folder + '/')) && words.every((w) => f.path.toLowerCase().includes(w)))
  })

  const nameOf = (p: string) => p.split('/').pop()!.replace(/\.\w+$/, '').replace(/^~/, '')
  const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/')).replace(/^_Система\/Assets\/(Images\/)?/, '')

  function lazy(img: HTMLImageElement, path: string) {
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        vault.blobUrl(path).then((u) => (img.src = u))
        io.disconnect()
      }
    }, { rootMargin: '200px' })
    io.observe(img)
    return { destroy: () => io.disconnect() }
  }
  let input: HTMLInputElement | undefined = $state()
  $effect(() => input?.focus())
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dlg" role="dialog" aria-modal="true" aria-label="Избери карта">
    <header>
      <h2>Избери карта</h2>
      <button class="btn" onclick={onclose}>Затвори</button>
    </header>
    <div class="filters">
      <input bind:this={input} type="search" bind:value={q} placeholder="Хомлет, Moathouse, пещера…" aria-label="Търси изображение" />
      <select bind:value={folder} aria-label="Папка">
        <option value="">Всички папки ({all.length})</option>
        {#each folders as f (f)}<option value={f}>{f.replace(/^_Система\/Assets\/(Images\/)?/, '')}</option>{/each}
      </select>
      <button class="btn" class:on={current === null} onclick={() => onpick(null)}>Празна мрежа</button>
    </div>

    <div class="scroll">
      {#if recent.length && !q && !folder}
        <h3>Последно ползвани</h3>
        <div class="grid">
          {#each recent as p (p)}
            <button class="tile" class:cur={p === current} onclick={() => onpick(p)}><img use:lazy={p} alt="" /><b>{nameOf(p)}</b><span>{dirOf(p)}</span></button>
          {/each}
        </div>
        <h3>Всички</h3>
      {/if}
      <div class="grid">
        {#each hits.slice(0, LIMIT) as f (f.path)}
          <button class="tile" class:cur={f.path === current} onclick={() => onpick(f.path)}><img use:lazy={f.path} alt="" /><b>{nameOf(f.path)}</b><span>{dirOf(f.path)}</span></button>
        {/each}
      </div>
      {#if hits.length > LIMIT}<p class="muted">Показани са {LIMIT} от {hits.length}. Стесни търсенето или избери папка.</p>{/if}
      {#if !hits.length}<p class="muted">Нищо не съвпада.</p>{/if}
    </div>
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 60; background: rgba(6,6,8,.75); display: grid; place-items: center; padding: 16px; }
  .dlg { width: min(1100px, 100%); height: min(820px, 100%); background: var(--bg-2); border: 1px solid var(--line); border-radius: 14px; display: grid; grid-template-rows: auto auto minmax(0, 1fr); overflow: hidden; }
  header { display: flex; align-items: center; padding: 14px 16px 8px; }
  h2 { font: 700 24px var(--sc); color: var(--gold); margin: 0; flex: 1; }
  h3 { font: 700 16px var(--sc); color: var(--ink-2); margin: 4px 0 10px; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px; padding: 0 16px 12px; border-bottom: 1px solid var(--line); }
  .filters input { flex: 2 1 220px; }
  .filters select { flex: 1 1 200px; }
  .filters input, .filters select { min-height: 40px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; font-size: 16px; }
  .btn.on { border-color: var(--gold); color: var(--gold); }
  .scroll { overflow-y: auto; padding: 14px 16px 24px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; margin-bottom: 18px; }
  .tile { display: grid; gap: 4px; padding: 6px; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; text-align: left; }
  .tile:hover, .tile.cur { border-color: var(--gold); }
  .tile img { width: 100%; aspect-ratio: 4/3; object-fit: cover; border-radius: 6px; background: var(--bg-3); }
  .tile b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tile span { font-size: 12px; color: var(--ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>

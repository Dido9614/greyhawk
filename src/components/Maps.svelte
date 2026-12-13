<script lang="ts">
  import { untrack } from 'svelte'
  import { app } from '../lib/app.svelte'

  const vault = $derived(app.vault!)
  let q = $state('')
  const all = $derived(vault.images())
  const folders = $derived([...new Set(all.map((f) => f.path.slice(0, f.path.lastIndexOf('/'))))].sort((a, b) => a.localeCompare(b, 'bg', { numeric: true })))
  let folder = $state(untrack(() => (vault.images().some((f) => f.path.startsWith('_Система/Assets/Maps/')) ? '_Система/Assets/Maps' : '')))
  let limit = $state(120)
  const imgs = $derived.by(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return all.filter((f) => (!folder || f.path.startsWith(folder + '/')) && words.every((w) => f.path.toLowerCase().includes(w)))
  })
  const nameOf = (p: string) => p.split('/').pop()!.replace(/\.\w+$/, '').replace(/^~/, '')

  function lazy(img: HTMLImageElement, path: string) {
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          vault.blobUrl(path).then((u) => (img.src = u))
          io.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    io.observe(img)
    return { destroy: () => io.disconnect() }
  }

  let open = $state<string | null>(null)
  let openUrl = $state('')
  let view = $state({ x: 0, y: 0, s: 1 })
  let drag: { x: number; y: number; vx: number; vy: number } | null = null

  async function show(p: string) {
    open = p
    openUrl = await vault.blobUrl(p)
    view = { x: 0, y: 0, s: 1 }
  }
  function close() {
    open = null
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    const f = e.deltaY < 0 ? 1.15 : 1 / 1.15
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2
    const s = Math.min(8, Math.max(0.2, view.s * f))
    view = { s, x: cx - ((cx - view.x) * s) / view.s, y: cy - ((cy - view.y) * s) / view.s }
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && close()} />

<div class="wrap">
  <header>
    <h1>Карти</h1>
    <input type="search" bind:value={q} placeholder="Хомлет, манастир, пещера…" aria-label="Филтър" />
    <select bind:value={folder} aria-label="Папка" onchange={() => (limit = 120)}>
      <option value="">Всички папки ({all.length})</option>
      {#each folders as f (f)}<option value={f}>{f.replace(/^_Система\/Assets\/(Images\/)?/, '')}</option>{/each}
    </select>
    <span class="muted">{imgs.length} изображения</span>
  </header>
  <div class="grid">
    {#each imgs.slice(0, limit) as f (f.path)}
      <button class="tile" onclick={() => show(f.path)}>
        <img use:lazy={f.path} alt={nameOf(f.path)} />
        <span>{nameOf(f.path)}</span>
      </button>
    {/each}
  </div>
  {#if imgs.length > limit}<button class="btn more" onclick={() => (limit += 120)}>Покажи още ({imgs.length - limit})</button>{/if}
</div>

{#if open}
  <div class="lb" role="dialog" aria-modal="true" aria-label={nameOf(open)}>
    <div class="bar">
      <b>{nameOf(open)}</b>
      <button class="btn primary" onclick={() => open && app.useMap(open)}>На масата</button>
      <button class="btn" onclick={() => (view = { x: 0, y: 0, s: 1 })}>Цяла</button>
      <button class="btn" onclick={close}>Затвори</button>
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="stage"
      onwheel={wheel}
      onpointerdown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y } }}
      onpointermove={(e) => { if (drag) view = { ...view, x: drag.vx + e.clientX - drag.x, y: drag.vy + e.clientY - drag.y } }}
      onpointerup={() => (drag = null)}
    >
      {#if openUrl}<img src={openUrl} alt="" style="transform: translate({view.x}px,{view.y}px) scale({view.s})" draggable="false" />{/if}
    </div>
  </div>
{/if}

<style>
  .wrap { max-width: 1300px; margin: 0 auto; padding: 24px clamp(16px, 4vw, 40px) 64px; }
  header { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 18px; }
  h1 { font: 700 36px var(--sc); color: var(--gold); margin: 0 12px 0 0; }
  header input[type=search] { min-height: 40px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 0 12px; width: min(320px, 100%); }
  header select { min-height: 40px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; padding: 0 10px; max-width: 320px; }
  .more { margin: 18px auto 0; display: block; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
  .tile { display: grid; gap: 6px; padding: 8px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; text-align: left; }
  .tile:hover { border-color: var(--gold); }
  .tile img { width: 100%; aspect-ratio: 4/3; object-fit: cover; border-radius: 6px; background: var(--bg-3); }
  .tile span { font-size: 14px; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lb { position: fixed; inset: 0; background: rgba(8,8,10,.94); z-index: 50; display: flex; flex-direction: column; }
  .bar { display: flex; gap: 8px; align-items: center; padding: 10px 14px; }
  .bar b { flex: 1; font: 700 18px var(--sc); color: var(--gold); }
  .stage { flex: 1; overflow: hidden; display: grid; place-items: center; cursor: grab; touch-action: none; }
  .stage img { max-width: 100%; max-height: 100%; transform-origin: center; user-select: none; }
</style>

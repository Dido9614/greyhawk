<script lang="ts">
  import { app } from '../lib/app.svelte'

  const vault = $derived(app.vault!)
  let q = $state('')
  let onlyMaps = $state(true)

  const imgs = $derived(
    vault
      .images()
      .filter((f) => !onlyMaps || /map|карт|атлас/i.test(f.path))
      .filter((f) => !q.trim() || f.path.toLowerCase().includes(q.trim().toLowerCase())),
  )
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
    <label><input type="checkbox" bind:checked={onlyMaps} /> само папките с карти</label>
    <span class="muted">{imgs.length} изображения</span>
  </header>
  <div class="grid">
    {#each imgs as f (f.path)}
      <button class="tile" onclick={() => show(f.path)}>
        <img use:lazy={f.path} alt={nameOf(f.path)} />
        <span>{nameOf(f.path)}</span>
      </button>
    {/each}
  </div>
</div>

{#if open}
  <div class="lb" role="dialog" aria-modal="true" aria-label={nameOf(open)}>
    <div class="bar">
      <b>{nameOf(open)}</b>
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
  label { font-size: 14px; color: var(--ink-2); display: flex; gap: 6px; align-items: center; }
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

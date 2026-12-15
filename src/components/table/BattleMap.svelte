<script module lang="ts">
  export type Tool = 'move' | 'ruler' | 'area' | 'grid' | 'fog'
</script>

<script lang="ts">
  import { app } from '../../lib/app.svelte'
  import { estimateGrid, grayFromImage } from '../../lib/game/grid'
  import { addLog, damageHero, feet, fogOf, fogRect, moveToken, setHeroHp, setTokenHp, type Area, type AreaShape, type Calibration, type Token } from '../../lib/game/state'
  import type { GameStore } from '../../lib/game/store.svelte'

  let { store, tool, selected = $bindable(), areaShape, areaSize, areaLabel = '', onarea, fogMode = 'r', peek = false }: { store: GameStore; tool: Tool; selected: string | null; areaShape: AreaShape; areaSize: number; areaLabel?: string; onarea?: (a: Area) => void; fogMode?: 'r' | 'h'; peek?: boolean } = $props()

  // Portraits of tokens (images in the vault).
  let portraits = $state<Record<string, string>>({})
  $effect(() => {
    const want = [...new Set(store.game.battle.tokens.map((t) => t.img).filter((x): x is string => !!x))]
    for (const p of want) {
      if (portraits[p] || !app.vault) continue
      app.vault.blobUrl(p).then((u) => (portraits = { ...portraits, [p]: u })).catch(() => {})
    }
  })

  const COLORS: Record<string, string> = { pc: '#4f9cf0', foe: '#d94a3d', ally: '#4fb07c', npc: '#c9a24a' }
  const BLANK = { w: 2100, h: 1400 }

  const g = $derived(store.game)
  const mapPath = $derived(g.battle.map)
  let url = $state('')
  let size = $state({ w: BLANK.w, h: BLANK.h })
  let detecting = $state(false)

  const cal: Calibration = $derived(mapPath ? (g.calib[mapPath] ?? { grid: 70, ox: 0, oy: 0 }) : { grid: 70, ox: 0, oy: 0 })
  const ft = $derived(cal.ft ?? 5)

  let vp: HTMLDivElement | undefined = $state()
  let view = $state({ x: 0, y: 0, s: 0.5 })

  // Load the map image; detect its grid the first time it is used.
  $effect(() => {
    const p = mapPath
    if (!p || !app.vault) {
      url = ''
      size = { ...BLANK }
      queueMicrotask(fit)
      return
    }
    let gone = false
    app.vault.blobUrl(p).then((u) => {
      if (gone) return
      const img = new Image()
      img.onload = () => {
        if (gone) return
        url = u
        size = { w: img.naturalWidth, h: img.naturalHeight }
        fit()
        if (!store.game.calib[p]) {
          detecting = true
          setTimeout(() => {
            try {
              const { gray, w, h, scale } = grayFromImage(img)
              const r = estimateGrid(gray, w, h, scale)
              store.game.calib[p] = { grid: r.grid, ox: r.ox, oy: r.oy }
              store.changed()
            } finally {
              detecting = false
            }
          }, 30)
        }
      }
      img.src = u
    })
    return () => (gone = true)
  })

  function fit() {
    if (!vp) return
    const r = vp.getBoundingClientRect()
    const s = Math.min(r.width / size.w, r.height / size.h) * 0.96 || 0.5
    view = { s, x: (r.width - size.w * s) / 2, y: (r.height - size.h * s) / 2 }
  }
  export function zoom(f: number, cx?: number, cy?: number) {
    if (!vp) return
    const r = vp.getBoundingClientRect()
    cx ??= r.width / 2
    cy ??= r.height / 2
    const s = Math.min(6, Math.max(0.03, view.s * f))
    view = { s, x: cx - ((cx - view.x) * s) / view.s, y: cy - ((cy - view.y) * s) / view.s }
  }
  export function fitView() {
    fit()
  }
  export function centerOn(t: Token) {
    if (!vp) return
    const r = vp.getBoundingClientRect()
    const [px, py] = cellPx(t.x + t.size / 2, t.y + t.size / 2)
    view = { ...view, x: r.width / 2 - px * view.s, y: r.height / 2 - py * view.s }
  }
  export function visibleCenterCell(): [number, number] {
    if (!vp) return [0, 0]
    const r = vp.getBoundingClientRect()
    return pxCell((r.width / 2 - view.x) / view.s, (r.height / 2 - view.y) / view.s)
  }

  const cellPx = (cx: number, cy: number): [number, number] => [cal.ox + cx * cal.grid, cal.oy + cy * cal.grid]
  const pxCell = (px: number, py: number): [number, number] => [Math.floor((px - cal.ox) / cal.grid), Math.floor((py - cal.oy) / cal.grid)]
  const toStage = (e: PointerEvent | WheelEvent): [number, number] => {
    const r = vp!.getBoundingClientRect()
    return [(e.clientX - r.left - view.x) / view.s, (e.clientY - r.top - view.y) / view.s]
  }

  // Interaction state
  let drag = $state<{ id: string; start: [number, number]; cell: [number, number]; dx: number; dy: number } | null>(null)
  let pan: { x: number; y: number; vx: number; vy: number } | null = null
  let ruler = $state<{ a: [number, number]; b: [number, number] } | null>(null)
  let draft = $state<{ o: [number, number]; p: [number, number] } | null>(null)
  let fogDrag = $state<{ a: [number, number]; b: [number, number] } | null>(null)
  const fog = $derived(fogOf(g, mapPath))
  let tip = $state<{ x: number; y: number; text: string } | null>(null)

  function showTip(e: PointerEvent, text: string) {
    const r = vp!.getBoundingClientRect()
    tip = { x: e.clientX - r.left + 16, y: e.clientY - r.top + 16, text }
  }

  function tokenDown(e: PointerEvent, t: Token) {
    if (tool !== 'move') return
    e.stopPropagation()
    selected = t.id
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const [sx, sy] = toStage(e)
    const [px, py] = cellPx(t.x, t.y)
    drag = { id: t.id, start: [t.x, t.y], cell: [t.x, t.y], dx: sx - px, dy: sy - py }
  }
  function tokenMove(e: PointerEvent, t: Token) {
    if (!drag || drag.id !== t.id) return
    const [x, y] = toStage(e)
    drag.cell = pxCell(x - drag.dx + cal.grid / 2, y - drag.dy + cal.grid / 2)
    const d = feet({ x: drag.start[0], y: drag.start[1] }, { x: drag.cell[0], y: drag.cell[1] }, ft)
    const left = t.speed - t.moved - d
    showTip(e, `${d} фута · ${left >= 0 ? 'остават ' + left : 'над скоростта с ' + -left}`)
  }
  function tokenUp(t: Token) {
    if (!drag || drag.id !== t.id) return
    const [x, y] = drag.cell
    drag = null
    tip = null
    moveToken(store.game, t.id, x, y)
    store.changed()
  }
  /** Squares the dragged token can still reach this turn (2024: every square, diagonals too, is 5 feet). */
  const reach = $derived.by(() => {
    if (!drag) return []
    const t = g.battle.tokens.find((k) => k.id === drag!.id)
    if (!t) return []
    const r = Math.floor(Math.max(0, t.speed - t.moved) / ft)
    if (r <= 0 || r > 40) return []
    const out: [number, number][] = []
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx || dy) out.push([drag.start[0] + dx, drag.start[1] + dy])
    return out
  })

  // ---- Right-click menu of a token ----
  let menu = $state<{ id: string; x: number; y: number } | null>(null)
  let menuAmt = $state(5)
  let menuDel = $state(false)
  const menuTok = $derived(menu ? g.battle.tokens.find((t) => t.id === menu!.id) ?? null : null)
  function tokenMenu(e: MouseEvent, t: Token) {
    e.preventDefault()
    selected = t.id
    menuDel = false
    menu = { id: t.id, x: Math.min(e.clientX, innerWidth - 240), y: Math.min(e.clientY, innerHeight - 260) }
  }
  function menuHp(sign: 1 | -1) {
    const t = menuTok
    if (!t) return
    const n = Math.max(0, Math.round(menuAmt || 0))
    if (t.kind === 'pc' && t.name === g.hero.name) {
      if (sign < 0) damageHero(store.game, n)
      else setHeroHp(store.game, g.hero.hp + n)
    } else setTokenHp(store.game, t.id, t.hp + sign * n)
    store.changed()
  }
  function menuCond(v: string) {
    if (!menuTok) return
    menuTok.cond = v.slice(0, 120)
    const m = g.party.find((p) => p.id === menuTok!.id)
    if (m) m.cond = menuTok.cond
    store.changed()
  }
  function menuHide() {
    if (!menuTok) return
    menuTok.hidden = !menuTok.hidden || undefined
    store.changed()
  }
  function menuRemove() {
    if (!menuTok) return
    if (!menuDel) {
      menuDel = true
      return
    }
    addLog(store.game, `${menuTok.name} е махнат от картата`)
    store.game.battle.tokens = g.battle.tokens.filter((t) => t.id !== menuTok!.id)
    menu = null
    store.changed()
  }

  function tokenKey(e: KeyboardEvent, t: Token) {
    const d = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, number[]>)[e.key]
    if (!d) return
    e.preventDefault()
    selected = t.id
    moveToken(store.game, t.id, t.x + d[0], t.y + d[1])
    store.changed()
  }

  function down(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('.tok')) return
    vp!.setPointerCapture(e.pointerId)
    const p = toStage(e)
    if (tool === 'ruler') {
      const c = pxCell(...p)
      ruler = { a: c, b: c }
      return
    }
    if (tool === 'area') {
      draft = { o: p, p }
      return
    }
    if (tool === 'fog') {
      const c = pxCell(...p)
      fogDrag = { a: c, b: c }
      return
    }
    pan = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
  }
  function move(e: PointerEvent) {
    if (pan) {
      view = { ...view, x: pan.vx + e.clientX - pan.x, y: pan.vy + e.clientY - pan.y }
    } else if (ruler) {
      ruler.b = pxCell(...toStage(e))
      showTip(e, feet({ x: ruler.a[0], y: ruler.a[1] }, { x: ruler.b[0], y: ruler.b[1] }, ft) + ' фута')
    } else if (draft) {
      draft.p = toStage(e)
      showTip(e, `${areaSize} фута`)
    } else if (fogDrag) {
      fogDrag.b = pxCell(...toStage(e))
    }
  }
  function up() {
    pan = null
    if (fogDrag) {
      const { a, b } = fogDrag
      fogDrag = null
      fogRect(store.game, mapPath, fogMode, a[0], a[1], b[0], b[1])
      store.changed()
    }
    if (ruler) ruler = null
    if (draft) {
      const { o, p } = draft
      draft = null
      const a: Area = {
        id: 'a' + Date.now().toString(36),
        shape: areaShape,
        size: areaSize,
        cx: (o[0] - cal.ox) / cal.grid,
        cy: (o[1] - cal.oy) / cal.grid,
        angle: Math.round((Math.atan2(p[1] - o[1], p[0] - o[0]) * 180) / Math.PI),
        label: areaLabel,
      }
      store.game.battle.areas.push(a)
      store.changed()
      onarea?.(a)
    }
    tip = null
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    const r = vp!.getBoundingClientRect()
    zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top)
  }

  function shape(a: { shape: AreaShape; size: number; cx: number; cy: number; angle: number }) {
    const cx = cal.ox + a.cx * cal.grid,
      cy = cal.oy + a.cy * cal.grid
    const R = (a.size / ft) * cal.grid
    const t = (a.angle * Math.PI) / 180
    if (a.shape === 'circle') return { kind: 'circle' as const, cx, cy, r: R }
    if (a.shape === 'cube') return { kind: 'poly' as const, points: [[cx - R / 2, cy - R / 2], [cx + R / 2, cy - R / 2], [cx + R / 2, cy + R / 2], [cx - R / 2, cy + R / 2]] }
    if (a.shape === 'line') {
      const w = cal.grid / 2
      const ex = cx + Math.cos(t) * R,
        ey = cy + Math.sin(t) * R
      const nx = -Math.sin(t) * w,
        ny = Math.cos(t) * w
      return { kind: 'poly' as const, points: [[cx + nx, cy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [cx - nx, cy - ny]] }
    }
    const h = Math.atan(0.5),
      L = R / Math.cos(h)
    return { kind: 'poly' as const, points: [[cx, cy], [cx + Math.cos(t - h) * L, cy + Math.sin(t - h) * L], [cx + Math.cos(t + h) * L, cy + Math.sin(t + h) * L]] }
  }
  const pts = (p: number[][]) => p.map((q) => q.join(',')).join(' ')

  const draftArea = $derived(
    draft
      ? { shape: areaShape, size: areaSize, cx: (draft.o[0] - cal.ox) / cal.grid, cy: (draft.o[1] - cal.oy) / cal.grid, angle: (Math.atan2(draft.p[1] - draft.o[1], draft.p[0] - draft.o[0]) * 180) / Math.PI }
      : null,
  )

  // Calibration panel
  function setCal(k: keyof Calibration, v: number) {
    if (!mapPath || !Number.isFinite(v)) return
    const next: Calibration = { ...cal, [k]: v }
    if (next.ft === 5) delete next.ft
    store.game.calib[mapPath] = next
    store.changed()
  }
  async function redetect() {
    if (!mapPath || !url) return
    detecting = true
    await new Promise((r) => setTimeout(r, 30))
    const img = new Image()
    img.src = url
    await img.decode()
    const { gray, w, h, scale } = grayFromImage(img)
    const r = estimateGrid(gray, w, h, scale)
    store.game.calib[mapPath] = { grid: r.grid, ox: r.ox, oy: r.oy, ...(cal.ft ? { ft: cal.ft } : {}) }
    store.changed()
    detecting = false
  }
  let showGrid = $state(true)
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="vp" class:cross={tool === 'ruler' || tool === 'area' || tool === 'fog'} bind:this={vp} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onwheel={wheel}>
  <div class="stage" style="width:{size.w}px;height:{size.h}px;transform:translate({view.x}px,{view.y}px) scale({view.s})">
    {#if url}<img src={url} alt="" draggable="false" />{:else}<div class="blank"></div>{/if}
    {#if showGrid}
      <div class="grid" style="background-size:{cal.grid}px {cal.grid}px;background-position:{cal.ox}px {cal.oy}px"></div>
    {/if}
    <svg width={size.w} height={size.h} viewBox="0 0 {size.w} {size.h}">
      {#each reach as [cx, cy] (cx + ',' + cy)}
        {@const [rx, ry] = cellPx(cx, cy)}
        <rect class="reach" x={rx} y={ry} width={cal.grid} height={cal.grid} />
      {/each}
      {#each g.battle.areas as a (a.id)}
        {@const s = shape(a)}
        {#if s.kind === 'circle'}<circle class="area" cx={s.cx} cy={s.cy} r={s.r} style="stroke-width:{cal.grid * 0.05}" />{:else}<polygon class="area" points={pts(s.points)} style="stroke-width:{cal.grid * 0.05}" />{/if}
      {/each}
      {#if draftArea}
        {@const s = shape(draftArea)}
        {#if s.kind === 'circle'}<circle class="area draft" cx={s.cx} cy={s.cy} r={s.r} style="stroke-width:{cal.grid * 0.05}" />{:else}<polygon class="area draft" points={pts(s.points)} style="stroke-width:{cal.grid * 0.05}" />{/if}
      {/if}
      {#if ruler}
        {@const a = cellPx(ruler.a[0] + 0.5, ruler.a[1] + 0.5)}
        {@const b = cellPx(ruler.b[0] + 0.5, ruler.b[1] + 0.5)}
        <line class="ruler" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} style="stroke-width:{cal.grid * 0.07}" />
      {/if}
      {#if drag}
        {@const t = g.battle.tokens.find((k) => k.id === drag!.id)}
        {#if t}
          {@const a = cellPx(drag.start[0] + t.size / 2, drag.start[1] + t.size / 2)}
          {@const b = cellPx(drag.cell[0] + t.size / 2, drag.cell[1] + t.size / 2)}
          <line class="ruler" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} style="stroke-width:{cal.grid * 0.06}" />
        {/if}
      {/if}
    </svg>
    {#each g.battle.tokens as t (t.id)}
      {@const at = drag?.id === t.id ? drag.cell : [t.x, t.y]}
      {@const [px, py] = cellPx(at[0], at[1])}
      {@const sz = t.size * cal.grid}
      <div
        class="tok"
        class:sel={selected === t.id}
        class:turn={g.battle.turn === t.id}
        class:down={t.hp <= 0}
        class:hid={t.hidden}
        role="button"
        tabindex="0"
        aria-label="{t.name}, {t.hp} от {t.maxHp} HP"
        class:pic={!!(t.img && portraits[t.img])}
        style="left:{px}px;top:{py}px;width:{sz}px;height:{sz}px;background:{t.img && portraits[t.img] ? `center / cover no-repeat url('${portraits[t.img]}'), ` : ''}{t.color ?? COLORS[t.kind]};font-size:{Math.max(10, sz * 0.32)}px;{t.img && portraits[t.img] ? `outline:${Math.max(2, sz * 0.06)}px solid ${t.color ?? COLORS[t.kind]};outline-offset:-1px` : ''}"
        onpointerdown={(e) => tokenDown(e, t)}
        onpointermove={(e) => tokenMove(e, t)}
        onpointerup={() => tokenUp(t)}
        onkeydown={(e) => tokenKey(e, t)}
        oncontextmenu={(e) => tokenMenu(e, t)}
        title="{t.name}: {t.hp}/{t.maxHp} HP{t.cond ? ' · ' + t.cond : ''}{t.speed ? ` · ${Math.max(0, t.speed - t.moved)} от ${t.speed} фута движение` : ''} (десен бутон: меню)"
      >
        {#if !(t.img && portraits[t.img])}{t.name.trim().slice(0, 2)}{/if}
        {#if typeof t.init === 'number'}<span class="ini">{t.init}</span>{/if}
        <span class="hp"><i style="width:{Math.max(0, Math.min(1, t.hp / Math.max(1, t.maxHp))) * 100}%;background:{t.hp / t.maxHp > 0.5 ? '#4fb07c' : t.hp / t.maxHp > 0.25 ? '#e0b040' : '#d94a3d'}"></i></span>
        <span class="nm" style="font-size:{Math.max(10, cal.grid * 0.2)}px">{t.name}</span>
      </div>
    {/each}
  </div>
  {#if menu && menuTok}
    <button class="scrim" aria-label="Затвори менюто" onpointerdown={(e) => e.stopPropagation()} onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null }}></button>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="tmenu" style="left:{menu.x}px;top:{menu.y}px" role="menu" tabindex="-1" aria-label="Жетон {menuTok.name}" onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()}>
      <b>{menuTok.name}</b> <span class="muted">{menuTok.hp}/{menuTok.maxHp} HP</span>
      <div class="r"><input type="number" min="0" bind:value={menuAmt} aria-label="Колко" /><button class="d" onclick={() => menuHp(-1)}>Щета</button><button class="h" onclick={() => menuHp(1)}>Лек</button></div>
      <input value={menuTok.cond} placeholder="състояния: отровен, повален…" aria-label="Състояния" onchange={(e) => menuCond(e.currentTarget.value)} />
      <div class="r">
        <button onclick={menuHide}>{menuTok.hidden ? 'Покажи' : 'Скрий'}</button>
        {#if menuTok.kind !== 'pc'}<button class="d" onclick={menuRemove}>{menuDel ? 'Сигурен ли си?' : 'Махни'}</button>{/if}
        <button onclick={() => (menu = null)}>Готово</button>
      </div>
    </div>
  {/if}
  {#if fog.on || fogDrag}
    <svg class="fog" width={size.w} height={size.h} viewBox="0 0 {size.w} {size.h}" style="transform:translate({view.x}px,{view.y}px) scale({view.s})">
      <defs>
        <mask id="fogmask">
          <rect x="0" y="0" width={size.w} height={size.h} fill="white" />
          {#each fog.ops as [m, x, y, w, h], i (i)}
            {@const [px, py] = cellPx(x, y)}
            <rect x={px} y={py} width={w * cal.grid} height={h * cal.grid} fill={m === 'r' ? 'black' : 'white'} />
          {/each}
        </mask>
      </defs>
      {#if fog.on}<rect x="0" y="0" width={size.w} height={size.h} fill="#08080b" opacity={peek ? 0.55 : 0.97} mask="url(#fogmask)" />{/if}
      {#if fogDrag}
        {@const x = Math.min(fogDrag.a[0], fogDrag.b[0])}
        {@const y = Math.min(fogDrag.a[1], fogDrag.b[1])}
        {@const [px, py] = cellPx(x, y)}
        <rect class="fogsel" class:hide={fogMode === 'h'} x={px} y={py} width={(Math.abs(fogDrag.a[0] - fogDrag.b[0]) + 1) * cal.grid} height={(Math.abs(fogDrag.a[1] - fogDrag.b[1]) + 1) * cal.grid} style="stroke-width:{cal.grid * 0.06}" />
      {/if}
    </svg>
  {/if}
  {#if tip}<div class="tip" style="left:{tip.x}px;top:{tip.y}px">{tip.text}</div>{/if}
  {#if detecting}<div class="note">Търся мрежата на картата…</div>{/if}

  {#if tool === 'grid'}
    <div class="calib" onpointerdown={(e) => e.stopPropagation()}>
      <b>Мрежа на картата</b>
      {#if !mapPath}<p class="muted">Празната мрежа е 70 px на квадрат.</p>{:else}
        {#each [['grid', 'Квадрат (px)', 8, 320, 0.05], ['ox', 'Отместване X', 0, 320, 0.5], ['oy', 'Отместване Y', 0, 320, 0.5]] as [k, label, min, max, step] (k)}
          <label>
            <span>{label}</span>
            <input type="range" {min} {max} {step} value={cal[k as keyof Calibration]} oninput={(e) => setCal(k as keyof Calibration, +e.currentTarget.value)} />
            <input type="number" {step} value={cal[k as keyof Calibration]} onchange={(e) => setCal(k as keyof Calibration, +e.currentTarget.value)} />
          </label>
        {/each}
        <label>
          <span>Квадрат е</span>
          <select value={ft} onchange={(e) => setCal('ft', +e.currentTarget.value)}><option value={5}>5 фута</option><option value={10}>10 фута</option></select>
          <span></span>
        </label>
        <div class="row">
          <button class="btn" onclick={redetect} disabled={detecting}>Познай отново</button>
          <label class="chk"><input type="checkbox" bind:checked={showGrid} /> покажи мрежата</label>
        </div>
        <p class="muted">Нагласи линиите да паснат на квадратите. Ако картата пише „1 square = 10 feet“, избери 10 фута. Записва се само.</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .vp { position: relative; overflow: hidden; background: #0b0b0e; touch-action: none; cursor: grab; height: 100%; }
  .vp.cross { cursor: crosshair; }
  .stage { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
  .stage img { display: block; width: 100%; height: 100%; user-select: none; }
  .blank { width: 100%; height: 100%; background: #2a2a30; }
  .grid { position: absolute; inset: 0; pointer-events: none; background-image: linear-gradient(to right, rgba(255,255,255,.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,.22) 1px, transparent 1px); }
  svg { position: absolute; inset: 0; overflow: visible; pointer-events: none; }
  .area { fill: rgba(224,112,58,.28); stroke: #e0703a; }
  .area.draft { stroke-dasharray: 10 6; }
  .ruler { stroke: var(--gold); stroke-dasharray: 10 8; stroke-linecap: round; }
  .tok { position: absolute; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; cursor: grab; touch-action: none; user-select: none; box-shadow: 0 0 0 3px rgba(0,0,0,.6); }
  .tok.sel { box-shadow: 0 0 0 3px var(--gold), 0 0 18px var(--gold); }
  .tok.turn { box-shadow: 0 0 0 4px #fff, 0 0 0 7px var(--ember), 0 0 24px var(--ember); }
  .ini { position: absolute; top: -6px; right: -6px; min-width: 22px; height: 22px; padding: 0 4px; border-radius: 11px; background: #111; border: 1px solid var(--gold); color: var(--gold); font-size: 12px; display: grid; place-items: center; }
  .fog { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; overflow: visible; }
  .fogsel { fill: rgba(127,178,232,.18); stroke: var(--blue); stroke-dasharray: 8 6; }
  .fogsel.hide { fill: rgba(0,0,0,.4); stroke: #888; }
  :global(rect.reach) { fill: rgba(79, 176, 124, .16); stroke: rgba(79, 176, 124, .35); stroke-width: 1; pointer-events: none; }
  .scrim { position: fixed; inset: 0; z-index: 30; background: transparent; border: 0; }
  .tmenu { position: fixed; z-index: 31; width: 230px; display: grid; gap: 6px; background: var(--bg-2); border: 1px solid #6b5426; border-radius: 10px; padding: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, .55); font-size: 14px; }
  .tmenu b { font: 700 15px var(--sc); color: var(--gold); }
  .tmenu .r { display: flex; gap: 4px; }
  .tmenu input { min-height: 30px; width: 100%; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 0 8px; color: var(--ink); }
  .tmenu .r input { width: 64px; flex: none; }
  .tmenu button { flex: 1; min-height: 30px; background: var(--bg-3); border: 1px solid var(--line); border-radius: 6px; color: var(--ink); font-size: 13px; }
  .tmenu .d { border-color: #7a3028; } .tmenu .h { border-color: #2f5a42; }
  .tok.down { filter: grayscale(1) brightness(.6); }
  .tok.hid { opacity: .45; }
  .hp { position: absolute; left: 8%; right: 8%; bottom: -3px; height: 5px; background: #000; border-radius: 3px; overflow: hidden; }
  .hp i { display: block; height: 100%; }
  .nm { position: absolute; top: 100%; margin-top: 4px; white-space: nowrap; background: rgba(10,10,12,.82); padding: 1px 6px; border-radius: 6px; font-weight: 600; pointer-events: none; }
  .tip { position: absolute; pointer-events: none; background: rgba(10,10,12,.92); border: 1px solid var(--gold); padding: 3px 8px; border-radius: 6px; font-weight: 600; white-space: nowrap; z-index: 5; }
  .note { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); background: #3a2f1c; color: var(--gold); padding: 6px 12px; border-radius: 8px; }
  .calib { position: absolute; left: 12px; bottom: 12px; width: min(340px, calc(100% - 24px)); background: var(--bg-2); border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: grid; gap: 8px; z-index: 6; cursor: default; }
  .calib label { display: grid; grid-template-columns: 112px 1fr 72px; gap: 8px; align-items: center; font-size: 14px; color: var(--ink-2); }
  .calib select { background: var(--bg); border: 1px solid var(--line); border-radius: 6px; min-height: 32px; }
  .calib input[type=number] { background: var(--bg); border: 1px solid var(--line); border-radius: 6px; min-height: 32px; padding: 0 6px; }
  .calib .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .calib .chk { display: flex; grid-template-columns: none; gap: 6px; }
  .calib p { margin: 0; font-size: 13px; }
</style>

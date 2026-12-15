<script lang="ts">
  import { isCreatureNote } from '../lib/game/srd'
  import DOMPurify from 'dompurify'
  import { app } from '../lib/app.svelte'
  import { createRenderer, noteHref, slugify } from '../lib/vault/render'

  let { path, heading }: { path: string; heading?: string } = $props()

  const renderer = createRenderer()
  const vault = $derived(app.vault!)
  const note = $derived(vault.notes.get(path))
  const backlinks = $derived(note ? vault.backlinksOf(path) : [])

  const html = $derived.by(() => {
    if (!note) return ''
    const raw = renderer.render(note.body, {
      resolve: (t) => vault.resolve(t, path),
      titleOf: (p) => vault.notes.get(p)?.title ?? p.split('/').pop()!.replace(/\.md$/, ''),
    })
    return DOMPurify.sanitize(raw, { ADD_ATTR: ['target'], ADD_TAGS: ['details', 'summary'], FORBID_TAGS: ['style', 'form', 'input', 'button'] })
  })

  const hasH1 = $derived(note ? /^#\s/m.test(note.body) : false)
  const crumbs = $derived(note ? note.folder.split('/').filter(Boolean).map((s) => s.replace(/^\d+\.\s*/, '')) : [])

  type Chip = { k: string; v: string; href?: string; dm?: boolean }
  const chips = $derived.by(() => {
    if (!note) return [] as Chip[]
    const out: Chip[] = []
    const fm = note.frontmatter
    const list = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String)
    for (const p of list(fm['принадлежи'])) {
      const target = vault.resolve(p.replace(/^\[\[|\]\]$/g, ''), path)
      out.push({ k: 'част от', v: p.replace(/^\[\[|\]\]$/g, ''), href: target?.endsWith('.md') ? noteHref(target) : undefined })
    }
    for (const t of note.tags.slice(0, 8)) out.push({ k: '#', v: t, href: '#/search/' + encodeURIComponent(t) })
    if (fm['dm_only'] === true) out.push({ k: '', v: 'само за ДМ', dm: true })
    return out
  })

  let body: HTMLElement | undefined = $state()

  // Load vault images and wire file links after each render.
  $effect(() => {
    if (!body || !html) return
    const el = body
    for (const img of el.querySelectorAll<HTMLImageElement>('img')) {
      let p = img.dataset.vaultSrc
      const src = img.getAttribute('src')
      if (!p && src && !/^(https?:|data:|blob:)/i.test(src)) p = vault.resolve(decodeURI(src), path)
      if (!p) continue
      const imgPath = p
      vault.blobUrl(imgPath).then((u) => (img.src = u)).catch(() => img.replaceWith(Object.assign(document.createElement('span'), { className: 'unresolved', textContent: imgPath })))
      if (!img.parentElement?.classList.contains('img-wrap')) {
        const wrap = document.createElement('span')
        wrap.className = 'img-wrap'
        img.replaceWith(wrap)
        wrap.appendChild(img)
        const b = document.createElement('button')
        b.className = 'to-table'
        b.type = 'button'
        b.textContent = 'На масата'
        b.title = 'Отвори като бойна карта'
        b.addEventListener('click', (e) => {
          e.preventDefault()
          app.useMap(imgPath)
        })
        wrap.appendChild(b)
      }
    }
    for (const a of el.querySelectorAll<HTMLAnchorElement>('a[data-vault-file]')) {
      a.addEventListener('click', async (e) => {
        e.preventDefault()
        window.open(await vault.blobUrl(a.dataset.vaultFile!), '_blank', 'noopener')
      })
    }
    queueMicrotask(() => {
      if (heading) {
        const target = el.querySelector('#h-' + CSS.escape(slugify(heading)))
        if (target) return target.scrollIntoView({ block: 'start' })
      }
      document.getElementById('main')?.scrollTo({ top: 0 })
    })
  })

  const obsidianUrl = $derived(`obsidian://open?vault=${encodeURIComponent(vault.source.name)}&file=${encodeURIComponent(path.replace(/\.md$/, ''))}`)
</script>

{#if !note}
  <div class="missing">
    <h1>Няма такава бележка</h1>
    <p class="muted">{path}</p>
    <a href="#/">Към началото</a>
  </div>
{:else}
  <article class="page" class:statblock={isCreatureNote(note)}>
    <header>
      {#if crumbs.length}<p class="crumbs">{crumbs.join(' › ')}</p>{/if}
      {#if !hasH1}<h1 class="title">{note.title}</h1>{/if}
      {#if chips.length}
        <ul class="chips">
          {#each chips as c}
            <li>{#if c.href}<a href={c.href}>{c.k ? c.k + ' ' : ''}{c.v}</a>{:else}<span class:dm={c.dm}>{c.v}</span>{/if}</li>
          {/each}
        </ul>
      {/if}
    </header>
    <div class="prose" bind:this={body}>
      {@html html}
    </div>
    <footer>
      {#if backlinks.length}
        <h2>Споменава се в</h2>
        <ul class="back">
          {#each backlinks as b (b)}
            <li><a href={noteHref(b)}>{vault.notes.get(b)?.title ?? b}</a></li>
          {/each}
        </ul>
      {/if}
      <p class="foot"><a href={obsidianUrl}>Отвори в Obsidian</a> · <span>{path}</span></p>
    </footer>
  </article>
{/if}

<style>
  @media (max-width: 600px) { .page { margin: 0 0 64px; border-radius: 0; } }
  .page { background: var(--page); color: var(--page-ink); max-width: 920px; margin: 24px auto 64px; padding: clamp(20px, 5vw, 56px); border-radius: 6px; box-shadow: 0 0 0 1px #3a3229, 0 18px 50px rgba(0,0,0,.45); }
  .crumbs { font: 600 13px var(--sans); color: var(--page-ink-2); margin: 0 0 6px; letter-spacing: .02em; }
  .title { font: 700 clamp(30px, 5vw, 44px)/1.05 var(--sc); color: #3b2a17; margin: 0 0 12px; }
  .chips { list-style: none; display: flex; flex-wrap: wrap; gap: 6px; padding: 0; margin: 0 0 18px; }
  .chips a, .chips span { display: inline-block; font: 600 13px var(--sans); padding: 3px 10px; border-radius: 999px; background: #e6d8b8; color: #5a3d16; text-decoration: none; }
  .chips span.dm { background: #7d2a15; color: #fbe9d8; }
  footer { margin-top: 40px; border-top: 1px solid var(--page-line); padding-top: 16px; font-family: var(--sans); }
  footer h2 { font: 700 18px var(--sc); color: #3b2a17; margin: 0 0 8px; }
  .back { columns: 2 220px; padding-left: 1.1em; margin: 0 0 16px; }
  .back a { color: var(--link); }
  .foot { font-size: 13px; color: var(--page-ink-2); }
  .foot a { color: var(--link); }
  .prose :global(.img-wrap) { position: relative; display: inline-block; max-width: 100%; }
  .prose :global(.to-table) { position: absolute; top: 8px; right: 8px; font: 700 13px var(--sans); padding: 6px 10px; border-radius: 8px; border: 0; background: rgba(20,16,10,.85); color: var(--gold); opacity: .0; transition: opacity .15s; cursor: pointer; }
  .prose :global(.img-wrap:hover .to-table), .prose :global(.to-table:focus-visible) { opacity: 1; }
  @media (hover: none) { .prose :global(.to-table) { opacity: 1; } }
  .missing { max-width: 600px; margin: 80px auto; text-align: center; }
</style>

<script lang="ts">
  import { app } from '../lib/app.svelte'
  import { buildTree } from '../lib/tree'
  import { noteHref } from '../lib/vault/render'

  const vault = $derived(app.vault!)
  const tree = $derived(buildTree(vault.notes.values()))
  const label = (s: string) => s.replace(/^\d+\.\s*/, '')

  const solo = $derived([...vault.notes.values()].filter((n) => /^Соло(\s|$|[–-])/i.test(n.name)))

  function scene(body: string): string {
    const m = /\*\*Текуща сцена:\*\*\s*([^\n]+)/.exec(body)
    return m ? m[1].replace(/^./, (c) => c.toUpperCase()).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/\*\*/g, '') : ''
  }
  function stateLine(body: string): string {
    const sec = /## Текущо състояние\n([\s\S]*?)(\n## |$)/.exec(body)
    return sec ? sec[1].split('\n').find((l) => l.startsWith('- '))?.slice(2).replace(/\*\*/g, '') ?? '' : ''
  }

  const sessions = $derived(
    [...vault.notes.values()]
      .filter((n) => /Записки/.test(n.folder) && /^\d+\s*-\s*Сесия/i.test(n.name))
      .sort((a, b) => parseInt(b.name) - parseInt(a.name))
      .slice(0, 5),
  )

  const recent = $derived(
    vault.files
      .filter((f) => f.path.endsWith('.md') && !f.path.split('/').some((s) => s.startsWith('_')))
      .sort((a, b) => b.modified - a.modified)
      .slice(0, 8),
  )

  let copied = $state('')
  async function copyPrompt(path: string) {
    const text = `Продължаваме соло играта. Прочети „${path}“ от трезора ми (D:\\${vault.source.name}) и продължи от текущата сцена.`
    try {
      await navigator.clipboard.writeText(text)
      copied = path
      setTimeout(() => (copied = ''), 2000)
    } catch {
      copied = ''
    }
  }
  const fmt = (t: number) => (t ? new Date(t).toLocaleDateString('bg-BG', { day: 'numeric', month: 'short' }) : '')
</script>

<div class="home">
  <section class="hero">
    <p class="kicker">Трезорът „{vault.source.name}“ · {vault.notes.size} бележки · {vault.images().length} изображения</p>
    <h1>Масата на ДМ-а</h1>
  </section>

  {#each solo as s (s.path)}
    <section class="solo">
      <div>
        <p class="tag">Соло игра</p>
        <h2><a href={noteHref(s.path)}>{s.title}</a></h2>
        {#if scene(s.body)}<p class="scene">{scene(s.body)}</p>{/if}
        {#if stateLine(s.body)}<p class="state">{stateLine(s.body)}</p>{/if}
      </div>
      <div class="acts">
        <a class="btn primary" href="#/table">Към масата</a>
        <a class="btn" href={noteHref(s.path)}>Дневник</a>
        <button class="btn" onclick={() => copyPrompt(s.path)}>{copied === s.path ? 'Копирано' : 'Копирай подкана за Claude'}</button>
      </div>
    </section>
  {/each}

  <section>
    <h2 class="sh">Раздели</h2>
    <div class="grid">
      {#each tree.folders as f (f.path)}
        <a class="card" href={f.notes[0] ? noteHref(f.notes[0].path) : '#/'} onclick={(e) => { if (!f.notes[0]) { e.preventDefault(); location.hash = '#/search/' + encodeURIComponent(label(f.name)) } }}>
          <b>{label(f.name)}</b><span>{f.count} бележки</span>
          <small>{f.folders.slice(0, 4).map((x) => label(x.name)).join(' · ')}</small>
        </a>
      {/each}
      <a class="card" href="#/maps"><b>Карти</b><span>{vault.images().length} изображения</span><small>бойни и регионални карти</small></a>
    </div>
  </section>

  <div class="cols">
    {#if sessions.length}
      <section>
        <h2 class="sh">Последни сесии</h2>
        <ul class="list">
          {#each sessions as n (n.path)}<li><a href={noteHref(n.path)}>{n.name}</a></li>{/each}
        </ul>
      </section>
    {/if}
    <section>
      <h2 class="sh">Последно променени</h2>
      <ul class="list">
        {#each recent as f (f.path)}
          <li><a href={noteHref(f.path)}>{vault.notes.get(f.path)?.title ?? f.path}</a> <span class="muted">{fmt(f.modified)}</span></li>
        {/each}
      </ul>
    </section>
  </div>
</div>

<style>
  .home { max-width: 1100px; margin: 0 auto; padding: 24px clamp(16px, 4vw, 40px) 64px; display: grid; gap: 28px; }
  .hero h1 { font: 700 clamp(34px, 6vw, 52px)/1.05 var(--sc); color: var(--gold); margin: 4px 0 0; }
  .kicker { margin: 0; color: var(--ink-3); font-size: 14px; }
  .solo { display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; align-items: end; background: var(--page); color: var(--page-ink); border-radius: 10px; padding: 22px 24px; box-shadow: 0 0 0 1px #3a3229; }
  .solo > div:first-child { flex: 1 1 420px; }
  .solo .tag { margin: 0; font: 700 13px var(--sans); color: #8a3b12; }
  .solo h2 { font: 700 28px/1.1 var(--sc); margin: 2px 0 8px; }
  .solo h2 a { color: #3b2a17; text-decoration: none; }
  .scene { font: 18px/1.5 var(--serif); margin: 0 0 6px; }
  .state { font-size: 14px; color: var(--page-ink-2); margin: 0; }
  .acts { display: flex; gap: 8px; flex-wrap: wrap; }
  .acts .btn:not(.primary) { background: #e6d8b8; color: #3b2a17; border-color: #cdb98f; }
  .acts a.btn { display: inline-flex; align-items: center; text-decoration: none; }
  .sh { font: 700 20px var(--sc); color: var(--ink); margin: 0 0 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  .card { display: grid; gap: 2px; padding: 16px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 10px; text-decoration: none; color: var(--ink); }
  .card:hover { border-color: var(--gold); }
  .card b { font: 700 19px var(--sc); color: var(--gold); }
  .card span { font-size: 14px; color: var(--ink-2); }
  .card small { font-size: 13px; color: var(--ink-3); }
  .cols { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 28px; }
  .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .list li { padding: 8px 10px; border-bottom: 1px solid var(--line); }
  .list a { color: var(--ink); text-decoration: none; }
  .list a:hover { color: var(--gold); }
</style>

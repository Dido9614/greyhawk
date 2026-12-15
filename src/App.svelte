<script lang="ts">
  import { app } from './lib/app.svelte'
  import Home from './components/Home.svelte'
  import Maps from './components/Maps.svelte'
  import NoteView from './components/NoteView.svelte'
  import SearchPage from './components/SearchPage.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import Welcome from './components/Welcome.svelte'
  import Table from './components/table/Table.svelte'
  import Turn from './components/Turn.svelte'
  import Book from './components/Book.svelte'
  import Settings from './components/Settings.svelte'
  import Toasts from './components/Toasts.svelte'
  import { prefs } from './lib/prefs.svelte'

  const title = $derived.by(() => {
    const r = app.route
    if (!app.vault) return 'Масата на ДМ-а'
    if (r.name === 'note') return (app.vault.notes.get(r.path)?.title ?? 'Бележка') + ' · Масата на ДМ-а'
    if (r.name === 'maps') return 'Карти · Масата на ДМ-а'
    if (r.name === 'table') return 'Маса за игра · Масата на ДМ-а'
    if (r.name === 'turn') return 'Игра · Масата на ДМ-а'
    if (r.name === 'search') return `Търсене: ${r.q} · Масата на ДМ-а`
    return 'Масата на ДМ-а'
  })
  $effect(() => {
    document.title = title
  })
  $effect(() => {
    prefs.theme
    prefs.size
    prefs.width
    prefs.apply()
  })
  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape' && app.menuOpen) app.menuOpen = false
  }
</script>

<svelte:window onkeydown={onkey} />
<Toasts />

{#if !app.vault}
  <Welcome />
{:else}
  <div class="shell" class:menu={app.menuOpen} class:focus={app.focus && app.route.name === 'turn'}>
    <aside>
      <div class="brand">
        <a href="#/">Масата на ДМ-а</a>
        <button class="icon" title="Прочети трезора наново" aria-label="Прочети трезора наново" onclick={() => app.refresh()} disabled={!!app.progress}>↻</button>
      </div>
      <Sidebar onnavigate={() => (app.menuOpen = false)} />
    </aside>
    {#if app.menuOpen}<button class="scrim" aria-label="Затвори менюто" onclick={() => (app.menuOpen = false)}></button>{/if}
    <button class="burger" aria-label="Меню" aria-expanded={app.menuOpen} onclick={() => (app.menuOpen = !app.menuOpen)}>☰</button>
    <main id="main" class:full={app.route.name === 'table' || app.route.name === 'turn'}>
      {#if app.progress}<div class="reload">Чета трезора… {app.progress.done}/{app.progress.total}</div>{/if}
      {#key app.route}
        {#if app.route.name === 'note'}
          <NoteView path={app.route.path} heading={app.route.heading} />
        {:else if app.route.name === 'turn'}
          <Turn />
        {:else if app.route.name === 'settings'}
          <Settings />
        {:else if app.route.name === 'book'}
          <Book />
        {:else if app.route.name === 'table'}
          <Table />
        {:else if app.route.name === 'maps'}
          <Maps />
        {:else if app.route.name === 'search'}
          <SearchPage q={app.route.q} />
        {:else}
          <Home />
        {/if}
      {/key}
    </main>
  </div>
{/if}

<style>
  .shell { height: 100%; display: grid; grid-template-columns: 300px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  aside { background: var(--bg-2); border-right: 1px solid var(--line); overflow-y: auto; }
  .brand { display: flex; align-items: center; gap: 8px; padding: 14px 14px 0; }
  .brand a { flex: 1; font: 700 20px var(--sc); color: var(--gold); text-decoration: none; }
  .icon { background: none; border: 1px solid var(--line); border-radius: 8px; width: 36px; height: 36px; color: var(--ink-2); }
  main { overflow-y: auto; height: 100%; }
  main.full { overflow: hidden; }
  @media (max-width: 900px) { main.full { overflow-y: auto; } }
  .burger { display: none; }
  .scrim { display: none; }
  .shell.focus .scrim { display: block; position: fixed; inset: 0; z-index: 39; background: rgba(0, 0, 0, .4); border: 0; }
  .shell.focus { grid-template-columns: minmax(0, 1fr); }
  .shell.focus aside { position: fixed; inset: 0 auto 0 0; width: min(320px, 86vw); z-index: 40; transform: translateX(-100%); transition: transform .2s; box-shadow: 0 0 40px rgba(0,0,0,.6); }
  .shell.focus.menu aside { transform: none; }
  .reload { position: sticky; top: 0; z-index: 5; background: #3a2f1c; color: var(--gold); padding: 6px 14px; font-size: 14px; }
  @media (max-width: 860px) {
    .shell { grid-template-columns: 1fr; }
    aside { position: fixed; inset: 0 auto 0 0; width: min(320px, 86vw); z-index: 40; transform: translateX(-100%); transition: transform .2s; box-shadow: 0 0 40px rgba(0,0,0,.6); }
    .shell.menu aside { transform: none; }
    .scrim { display: block; position: fixed; inset: 0; z-index: 39; background: rgba(0, 0, 0, .4); border: 0; }
    .burger { display: block; position: fixed; right: 14px; bottom: 14px; z-index: 41; width: 52px; height: 52px; border-radius: 50%; border: 0; background: var(--gold); color: #20180a; font-size: 22px; box-shadow: 0 6px 20px rgba(0,0,0,.5); }
  }
</style>

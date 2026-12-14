<script lang="ts">
  import DOMPurify from 'dompurify'
  import { app } from '../lib/app.svelte'
  import { stripStateBlocks } from '../lib/claude/apply'
  import { parseStory, STORY_PATH } from '../lib/claude/story'
  import { createRenderer, noteHref } from '../lib/vault/render'

  const vault = $derived(app.vault!)
  const renderer = createRenderer()
  let story = $state('')
  let loaded = $state(false)
  $effect(() => {
    vault.source
      .readText(STORY_PATH)
      .catch(() => '')
      .then((t) => {
        story = t
        loaded = true
      })
  })
  const turns = $derived(parseStory(story))
  const hero = $derived(app.game?.game.hero.name ?? 'героя')

  /** The DM text as book prose: no state block, no numbered options at the end. */
  function prose(md: string): string {
    const text = stripStateBlocks(md)
      .replace(/(\n\s*\d+\.\s[^\n]*)+\s*$/, '')
      .replace(/\n\s*(Какво правиш|Какво ще направиш)\?\s*$/i, '')
    const raw = renderer.render(text, { resolve: (t) => vault.resolve(t, STORY_PATH), titleOf: (p) => vault.notes.get(p)?.title ?? p })
    return DOMPurify.sanitize(raw, { FORBID_TAGS: ['style', 'form', 'input', 'button'] })
  }
  /** "14 декември 2026 г. в 19:25" → "14 декември 2026". */
  const day = (w: string) => w.split(/[,·]/)[0].replace(/\s*г\.?\s*(в\s*)?\d{1,2}:\d{2}.*$/, '').replace(/\s+\d{1,2}:\d{2}.*$/, '').trim()
</script>

<article class="book">
  <header>
    <p class="tools"><a href="#/turn">← към играта</a> <button class="btn" onclick={() => window.print()}>Печат / PDF</button></p>
    <h1>Хроника на {hero}</h1>
    <p class="sub">Соло приключение в Грейхоук · {turns.length} хода</p>
  </header>
  {#if loaded && !turns.length}<p class="muted">Още няма разказ. Изиграй първия ход в <a href="#/turn">„Игра“</a>.</p>{/if}
  {#each turns as t, i (t.n)}
    {#if t.scene || i === 0}<h2>{t.scene ?? 'Началото'}</h2>{/if}
    {#if t.when && (i === 0 || day(t.when) !== day(turns[i - 1].when))}<p class="date">{day(t.when)}</p>{/if}
    {#if t.player}<p class="pl">— {t.player}</p>{/if}
    <div class="dm">{@html prose(t.dm)}</div>
  {/each}
  <footer class="muted small">Записано в <a href={noteHref(STORY_PATH)}>{STORY_PATH}</a></footer>
</article>

<style>
  .book { max-width: 44em; margin: 0 auto; padding: 32px 24px 80px; font: 18px/1.7 Georgia, 'Times New Roman', serif; color: var(--ink); }
  header { text-align: center; margin-bottom: 32px; }
  .tools { display: flex; justify-content: space-between; align-items: center; font: 14px var(--sans); }
  h1 { font: 700 36px var(--sc); color: var(--gold); margin: 16px 0 4px; }
  .sub { color: var(--ink-3); font-style: italic; margin: 0; }
  h2 { font: 700 24px var(--sc); color: var(--gold); text-align: center; margin: 48px 0 8px; }
  h2::after { content: '❦'; display: block; font-size: 16px; color: var(--ink-3); margin-top: 4px; }
  .date { text-align: center; font: 12px var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
  .pl { font-style: italic; color: var(--ink-2); margin: 20px 0 6px; padding-left: 1em; border-left: 2px solid #5a4a22; }
  .dm :global(p) { margin: 0 0 .8em; text-indent: 1.4em; }
  .dm :global(p:first-child) { text-indent: 0; }
  footer { margin-top: 48px; text-align: center; font-family: var(--sans); }
  @media print {
    :global(aside), :global(.burger), .tools, footer { display: none !important; }
    :global(body), :global(main) { background: #fff !important; color: #000 !important; overflow: visible !important; height: auto !important; }
    :global(.shell) { display: block !important; height: auto !important; }
    .book { color: #000; max-width: none; padding: 0; font-size: 12pt; }
    h1, h2 { color: #000; }
    h2 { break-after: avoid; }
    .pl { color: #333; border-color: #999; }
  }
</style>

<script lang="ts">
  import type { Folder } from '../lib/tree'
  import { noteHref } from '../lib/vault/render'
  import Tree from './Tree.svelte'

  let { folder, current, depth = 0, open }: { folder: Folder; current?: string; depth?: number; open: Set<string> } = $props()

  const label = (name: string) => name.replace(/^\d+\.\s*/, '')
  function toggle(p: string) {
    if (open.has(p)) open.delete(p)
    else open.add(p)
  }
</script>

<ul class="tree" style="--d:{depth}">
  {#each folder.folders as f (f.path)}
    <li>
      <button class="dir" aria-expanded={open.has(f.path)} onclick={() => toggle(f.path)}>
        <span class="chev" aria-hidden="true">{open.has(f.path) ? '▾' : '▸'}</span>
        <span class="nm">{label(f.name)}</span>
        <span class="ct">{f.count}</span>
      </button>
      {#if open.has(f.path)}
        <Tree folder={f} {current} depth={depth + 1} {open} />
      {/if}
    </li>
  {/each}
  {#each folder.notes as n (n.path)}
    <li>
      <a class="note" class:cur={current === n.path} href={noteHref(n.path)} aria-current={current === n.path ? 'page' : undefined}>{n.title}</a>
    </li>
  {/each}
</ul>

<style>
  .tree { list-style: none; margin: 0; padding: 0; }
  .dir, .note { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; background: none; border: 0; border-radius: 6px; padding: 5px 8px 5px calc(8px + var(--d) * 14px); color: var(--ink-2); text-decoration: none; font-size: 15px; line-height: 1.3; min-height: 32px; }
  .dir { color: var(--ink); font-weight: 600; }
  .dir:hover, .note:hover { background: var(--bg-3); }
  .note { padding-left: calc(26px + var(--d) * 14px); }
  .note.cur { background: #3a2f1c; color: var(--gold); }
  .chev { width: 12px; color: var(--ink-3); flex: none; }
  .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ct { font-size: 12px; color: var(--ink-3); }
</style>

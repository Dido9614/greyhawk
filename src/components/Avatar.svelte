<script lang="ts">
  import { app } from '../lib/app.svelte'
  let { img, text, size = 26, color = '#3c8a5f' }: { img?: string; text: string; size?: number; color?: string } = $props()
  let url = $state('')
  $effect(() => {
    const p = img
    url = ''
    if (!p || !app.vault) return
    let gone = false
    app.vault.blobUrl(p).then((u) => !gone && (url = u)).catch(() => {})
    return () => (gone = true)
  })
</script>

<span class="av" aria-hidden="true" style="width:{size}px;height:{size}px;font-size:{Math.round(size * 0.42)}px;background:{url ? `center / cover no-repeat url('${url}')` : color}">{url ? '' : text.slice(0, 2)}</span>

<style>
  .av { border-radius: 50%; color: #fff; display: inline-grid; place-items: center; font-weight: 700; flex: none; }
</style>

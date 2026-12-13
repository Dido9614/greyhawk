<script lang="ts">
  import { ApiError, callClaude, loadSettings, MODELS, saveSettings, spent } from '../lib/claude/api'

  let { onclose }: { onclose: (saved: boolean) => void } = $props()

  const start = loadSettings()
  let key = $state(start.key)
  let model = $state(start.model)
  let show = $state(false)
  let status = $state('')
  let ok = $state(false)
  let testing = $state(false)
  const month = spent()

  async function test() {
    status = ''
    ok = false
    if (!key.trim().startsWith('sk-')) {
      status = 'Ключът трябва да започва със „sk-“. Копирай го целия от Anthropic Console.'
      return
    }
    testing = true
    try {
      const r = await callClaude({ key: key.trim(), model, system: 'Отговаряй с една дума.', user: 'Кажи „готов“.', maxTokens: 10 })
      ok = true
      status = `Работи. Claude отговори: „${r.text.trim()}“.`
    } catch (e) {
      status = e instanceof ApiError ? e.message : 'Неуспешна проверка: ' + ((e as Error)?.message ?? e)
    } finally {
      testing = false
    }
  }

  function save() {
    saveSettings({ key, model })
    onclose(true)
  }
  function forget() {
    key = ''
    saveSettings({ key: '', model })
    status = 'Ключът е изтрит от този браузър.'
    ok = false
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose(false)} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => e.target === e.currentTarget && onclose(false)}>
  <div class="dlg" role="dialog" aria-modal="true" aria-label="Настройки на ДМ">
    <header><h2>Настройки на ДМ</h2><button class="btn" onclick={() => onclose(false)}>Затвори</button></header>

    <ol class="how">
      <li>Влез в <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">console.anthropic.com → API Keys</a> и натисни <b>Create Key</b>.</li>
      <li>В <b>Billing</b> добави малко кредит (например $5). Един ход струва около 1 цент.</li>
      <li>Постави ключа тук, натисни <b>Провери</b> и после <b>Запази</b>.</li>
    </ol>

    <label class="lbl" for="key">API ключ</label>
    <div class="row">
      <input id="key" type={show ? 'text' : 'password'} bind:value={key} placeholder="sk-ant-…" autocomplete="off" spellcheck="false" oninput={() => { status = ''; ok = false }} />
      <button class="btn" onclick={() => (show = !show)}>{show ? 'Скрий' : 'Покажи'}</button>
    </div>
    <p class="muted small">Ключът се пази само в този браузър на това устройство. Не се качва в GitHub и не се записва в трезора. Не го използвай на чужд компютър.</p>

    <fieldset>
      <legend class="lbl">Модел на ДМ-а</legend>
      {#each MODELS as m (m.id)}
        <label class="model"><input type="radio" bind:group={model} value={m.id} /> <b>{m.label}</b> <span class="muted">{m.note}</span></label>
      {/each}
    </fieldset>

    <div class="row">
      <button class="btn" onclick={test} disabled={testing || !key.trim()}>{testing ? 'Проверявам…' : 'Провери'}</button>
      <button class="btn primary" onclick={save} disabled={!key.trim()}>Запази</button>
      {#if start.key}<button class="btn" onclick={forget}>Изтрий ключа</button>{/if}
    </div>
    {#if status}<p class={ok ? 'ok' : 'err'} role="status">{status}</p>{/if}
    <p class="muted small">Този месец от този браузър: {month.calls} заявки, около ${month.usd.toFixed(2)}. Точната сметка е в Anthropic Console → Usage.</p>
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 60; background: rgba(6,6,8,.75); display: grid; place-items: center; padding: 16px; }
  .dlg { width: min(600px, 100%); max-height: 100%; overflow-y: auto; background: var(--bg-2); border: 1px solid var(--line); border-radius: 14px; padding: 16px 18px; display: grid; gap: 10px; }
  header { display: flex; align-items: center; }
  h2 { font: 700 24px var(--sc); color: var(--gold); margin: 0; flex: 1; }
  .how { margin: 0; padding-left: 1.2em; display: grid; gap: 4px; }
  .lbl { font-size: 14px; font-weight: 600; color: var(--ink-2); }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .row input { flex: 1 1 260px; }
  input[type=text], input[type=password] { min-height: 42px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 0 10px; font: 15px ui-monospace, monospace; }
  fieldset { border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; display: grid; gap: 6px; margin: 0; }
  .model { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .small { font-size: 13px; margin: 0; }
  .ok { color: #8fd6a8; margin: 0; }
  .err { color: #f0a08a; margin: 0; }
</style>

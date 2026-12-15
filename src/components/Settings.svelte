<script lang="ts">
  import { loadSettings, MODELS, spent } from '../lib/claude/api'
  import { prefs } from '../lib/prefs.svelte'
  import ApiSettings from './ApiSettings.svelte'

  let api = $state(loadSettings())
  let apiOpen = $state(false)
  const month = spent()
  const modelName = $derived(MODELS.find((m) => m.id === api.model)?.label ?? api.model)
  function set<K extends 'size' | 'width' | 'theme' | 'mapMode' | 'enterSends' | 'dice'>(k: K, v: (typeof prefs)[K]) {
    prefs[k] = v
    prefs.save()
    prefs.apply()
  }
</script>

<div class="set">
  <p class="tools"><a href="#/turn">← към играта</a></p>
  <h1>Настройки</h1>

  <section>
    <h2>ДМ (Claude)</h2>
    <p>{api.key ? `Свързан директно · модел ${modelName}` : 'Не е свързан: ходовете се копират ръчно.'} · този месец ≈ ${month.usd.toFixed(2)}</p>
    <button class="btn primary" onclick={() => (apiOpen = true)}>{api.key ? 'Ключ и модел' : 'Свържи Claude'}</button>
    <p class="muted small">Ключът стои само в този браузър.</p>
  </section>

  <section>
    <h2>Четене</h2>
    <label>Размер на текста <b>{prefs.size}px</b><input type="range" min="14" max="22" step="1" value={prefs.size} oninput={(e) => set('size', +e.currentTarget.value)} /></label>
    <label>Ширина на разказа <b>{prefs.width}px</b><input type="range" min="560" max="1100" step="20" value={prefs.width} oninput={(e) => set('width', +e.currentTarget.value)} /></label>
    <div class="seg" role="radiogroup" aria-label="Тема">
      <span>Тема</span>
      <button role="radio" aria-checked={prefs.theme === 'book'} class:on={prefs.theme === 'book'} onclick={() => set('theme', 'book')}>Книга</button>
      <button role="radio" aria-checked={prefs.theme === 'dark'} class:on={prefs.theme === 'dark'} onclick={() => set('theme', 'dark')}>Тъмна</button>
      <button role="radio" aria-checked={prefs.theme === 'parchment'} class:on={prefs.theme === 'parchment'} onclick={() => set('theme', 'parchment')}>Пергамент</button>
    </div>
    <div class="sample dm-sample" style="font-size:{prefs.size}px;max-width:{prefs.width}px">
      Мъглата над Нир Дивал се вдига. На кея стои капитан Валмарк, ръката му е на дръжката на меча. — Закъсня, Балмонд.
    </div>
  </section>

  <section>
    <h2>Игра</h2>
    <div class="seg" role="radiogroup" aria-label="Карта">
      <span>Картата</span>
      <button role="radio" aria-checked={prefs.mapMode === 'auto'} class:on={prefs.mapMode === 'auto'} onclick={() => set('mapMode', 'auto')}>Сама при бой</button>
      <button role="radio" aria-checked={prefs.mapMode === 'always'} class:on={prefs.mapMode === 'always'} onclick={() => set('mapMode', 'always')}>Винаги</button>
      <button role="radio" aria-checked={prefs.mapMode === 'never'} class:on={prefs.mapMode === 'never'} onclick={() => set('mapMode', 'never')}>Само с бутона</button>
    </div>
    <label class="chk"><input type="checkbox" checked={prefs.enterSends} onchange={(e) => set('enterSends', e.currentTarget.checked)} /> Enter изпраща хода (Shift+Enter е нов ред). Изключено: изпраща Ctrl+Enter.</label>
    <label class="chk"><input type="checkbox" checked={prefs.dice} onchange={(e) => set('dice', e.currentTarget.checked)} /> Анимация на заровете</label>
  </section>

  <section>
    <h2>Клавиши в „Игра“</h2>
    <ul class="keys">
      <li><kbd>1</kbd>–<kbd>9</kbd> избира опция</li>
      <li><kbd>Space</kbd> хвърля поискания зар</li>
      <li><kbd>M</kbd> показва и скрива картата</li>
      <li><kbd>/</kbd> търсене в разказа · <kbd>Esc</kbd> затваря · <kbd>?</kbd> помощ</li>
      <li>Десен бутон върху жетон: щета, лек, състояния, скрий, махни</li>
    </ul>
  </section>
</div>

{#if apiOpen}
  <ApiSettings onclose={() => { apiOpen = false; api = loadSettings() }} />
{/if}

<style>
  .set { max-width: 760px; margin: 0 auto; padding: 24px 24px 80px; display: grid; gap: 18px; }
  h1 { font: 700 32px var(--sc); color: var(--gold); margin: 0; }
  h2 { font: 700 19px var(--sc); color: var(--gold); margin: 0 0 6px; }
  section { display: grid; gap: 10px; background: var(--bg-2); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
  section p { margin: 0; }
  label { display: grid; gap: 4px; font-size: 14px; }
  label b { color: var(--gold); font-weight: 600; }
  .chk { display: flex; gap: 8px; align-items: center; }
  .seg { display: flex; flex-wrap: wrap; align-items: center; gap: 0; }
  .seg span { font-size: 14px; margin-right: 10px; }
  .seg button { min-height: 34px; padding: 0 12px; background: var(--bg); border: 1px solid var(--line); margin-left: -1px; color: var(--ink-2); }
  .seg button:first-of-type { border-radius: 8px 0 0 8px; }
  .seg button:last-of-type { border-radius: 0 8px 8px 0; }
  .seg button.on { background: #4a3a17; color: var(--gold); font-weight: 700; }
  .sample { font-family: var(--serif); line-height: 1.6; padding: 12px 16px; border-radius: 4px 12px 12px 12px; border: 1px solid #4a3d24; border-left: 3px solid var(--gold); background: #1c1912; color: #eadfc8; }
  .keys { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
  kbd { background: var(--bg-3); border: 1px solid var(--line); border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; font-size: 12px; }
  .tools { margin: 0; font-size: 14px; }
  .small { font-size: 13px; }
</style>

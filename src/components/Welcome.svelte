<script lang="ts">
  import { app, supportsFsa } from '../lib/app.svelte'
</script>

<main class="welcome">
  <div class="box">
    <h1>Масата на ДМ-а</h1>
    <p class="lead">Справочник и маса за игра върху твоя Obsidian трезор.</p>

    {#if !supportsFsa}
      <p class="warn">Този браузър не може да отваря папки от диска. Отвори сайта в <b>Chrome</b> или <b>Edge</b> на компютъра.</p>
    {:else if app.progress}
      <p>Чета трезора… {app.progress.done} / {app.progress.total || '…'} бележки</p>
      <progress max={app.progress.total || 1} value={app.progress.done}></progress>
    {:else}
      <div class="acts">
        {#if app.savedName}
          <button class="btn primary" onclick={() => app.reopen()}>Отвори „{app.savedName}“</button>
          <button class="btn" onclick={() => app.pick()}>Друга папка…</button>
        {:else}
          <button class="btn primary" onclick={() => app.pick()}>Отвори трезора…</button>
        {/if}
      </div>
    {/if}
    {#if app.error}<p class="warn" role="alert">{app.error}</p>{/if}

    <p class="note">Трезорът не се качва никъде. Браузърът чете файловете направо от диска ти, а сайтът съдържа само кода на приложението.</p>
  </div>
</main>

<style>
  .welcome { min-height: 100%; display: grid; place-items: center; padding: 24px; background: radial-gradient(circle at 50% 30%, #2a2116, var(--bg) 70%); }
  .box { max-width: 560px; text-align: center; display: grid; gap: 14px; }
  h1 { font: 700 clamp(40px, 8vw, 64px)/1 var(--sc); color: var(--gold); margin: 0; }
  .lead { font: 20px/1.4 var(--serif); color: var(--ink); margin: 0; }
  .acts { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
  .acts .btn { min-height: 48px; font-size: 17px; }
  .warn { color: #f0a08a; }
  .note { font-size: 14px; color: var(--ink-3); }
  progress { width: 100%; accent-color: var(--gold); }
</style>

import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { app } from './lib/app.svelte'

// Development only: `?demo` loads a sample vault from /demo-vault/manifest.json.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  app.openDemo('/demo-vault/')
}

export default mount(App, { target: document.getElementById('app')! })

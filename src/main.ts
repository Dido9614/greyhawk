import { mount } from 'svelte'
import '@fontsource/eb-garamond/400.css'
import '@fontsource/eb-garamond/400-italic.css'
import '@fontsource/eb-garamond/600.css'
import '@fontsource/eb-garamond/700.css'
import '@fontsource/cormorant-sc/600.css'
import '@fontsource/cormorant-sc/700.css'
import './app.css'
import './theme-book.css'
import App from './App.svelte'
import { app } from './lib/app.svelte'

// Development only: `?demo` loads a sample vault from /demo-vault/manifest.json.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('demo')) {
  app.openDemo('/demo-vault/')
}

export default mount(App, { target: document.getElementById('app')! })

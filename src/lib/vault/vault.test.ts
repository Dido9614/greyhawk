import { describe, expect, it } from 'vitest'
import { parseNote, splitLink } from './parse'
import { createRenderer } from './render'
import { MemorySource } from './source'
import { Vault } from './vault'

const files = new Map<string, string>([
  ['3. Локации/Нир Див.md', '---\nпринадлежи:\n  - Централен Фланаес\n---\n# Нир Див\nЕзерото. Виж [[Грейхоук|града]] и [[Хейронеус#Храмове]].'],
  ['3. Локации/1. Грейхоук/Грейхоук.md', '---\naliases: [Свободният град]\n---\nГрадът.'],
  ['4. Персонажи/Хейронеус.md', '---\ntitle: Хейронеус\ntags: [божества]\n---\n## Храмове\nВ [[Свободният град]].\n> [!infobox]- Справка\n> **Вид:** бог\n\n```dataviewjs\nawait dv.view("x")\n```\n![[map.webp|300]]\n| a | b |\n|---|---|\n| [[Нир Див\\|езерото]] | 1 |'],
  ['_Система/Assets/map.webp', 'IMG'],
  ['.obsidian/app.json', '{}'],
  ['a/Същото.md', 'A'],
  ['b/c/Същото.md', 'B'],
  ['b/Линк.md', '[[Същото]] #таг-едно'],
])

const load = () => Vault.load(new MemorySource('t', new Map(files)))

describe('parse', () => {
  it('splits links with heading, alias and escaped table pipe', () => {
    expect(splitLink('Иуз Злият\\|Иуз', false)).toEqual({ target: 'Иуз Злият', heading: undefined, alias: 'Иуз', embed: false })
    expect(splitLink('Хейронеус#Тайни и мотиви|тайни', false)).toMatchObject({ target: 'Хейронеус', heading: 'Тайни и мотиви', alias: 'тайни' })
  })

  it('reads frontmatter, title, tags and ignores links in code', () => {
    const n = parseNote('x/Бележка.md', '---\ntags: [a, b]\n---\n# Заглавие\n`[[не]]` [[да]] #трети\n```\n[[също не]]\n```')
    expect(n.title).toBe('Заглавие')
    expect(n.tags.sort()).toEqual(['a', 'b', 'трети'])
    expect(n.links.map((l) => l.target)).toEqual(['да'])
  })

  it('survives broken frontmatter', () => {
    const n = parseNote('a.md', '---\nfoo: [unclosed\n---\nтяло')
    expect(n.frontmatter).toEqual({})
    expect(n.body.trim()).toBe('тяло')
  })
})

describe('vault', () => {
  it('skips .obsidian and resolves names, aliases and paths', async () => {
    const v = await load()
    expect(v.notes.has('.obsidian/app.json')).toBe(false)
    expect(v.resolve('Грейхоук')).toBe('3. Локации/1. Грейхоук/Грейхоук.md')
    expect(v.resolve('свободният град')).toBe('3. Локации/1. Грейхоук/Грейхоук.md')
    expect(v.resolve('map.webp')).toBe('_Система/Assets/map.webp')
    expect(v.resolve('1. Грейхоук/Грейхоук')).toBe('3. Локации/1. Грейхоук/Грейхоук.md')
    expect(v.resolve('Липсва')).toBeUndefined()
  })

  it('prefers same folder, then shortest path, for duplicate names', async () => {
    const v = await load()
    expect(v.resolve('Същото', 'b/Линк.md')).toBe('a/Същото.md')
    expect(v.resolve('Същото', 'b/c/Друго.md')).toBe('b/c/Същото.md')
  })

  it('builds backlinks and search', async () => {
    const v = await load()
    expect(v.backlinksOf('4. Персонажи/Хейронеус.md')).toEqual(['3. Локации/Нир Див.md'])
    expect(v.backlinksOf('3. Локации/Нир Див.md')).toContain('4. Персонажи/Хейронеус.md')
    expect(v.find('езер')[0].id).toBe('3. Локации/Нир Див.md')
    expect(v.find('божества')[0].id).toBe('4. Персонажи/Хейронеус.md')
    expect(v.sections().map((s) => s.label)).toEqual(['Локации', 'Персонажи', 'a', 'b'])
  })
})

describe('render', () => {
  it('renders wikilinks, callouts, embeds, tables and dataview placeholders', async () => {
    const v = await load()
    const from = '4. Персонажи/Хейронеус.md'
    const html = createRenderer().render(v.notes.get(from)!.body, {
      resolve: (t) => v.resolve(t, from),
      titleOf: (p) => v.notes.get(p)?.title ?? p,
    })
    expect(html).toContain('<details class="callout callout-infobox"><summary class="callout-title">Справка</summary>')
    expect(html).toContain('<strong>Вид:</strong> бог')
    expect(html).toContain('dv-placeholder')
    expect(html).not.toContain('dv.view')
    expect(html).toContain('data-vault-src="_Система/Assets/map.webp"')
    expect(html).toContain('width="300"')
    expect(html).toMatch(/<td><a class="internal" href="#\/n\/[^"]+">езерото<\/a><\/td>/)
    expect(html).toContain('id="h-храмове"')
  })

  it('marks unresolved links and keeps aliases', async () => {
    const v = await load()
    const html = createRenderer().render('[[Няма го|друго]] и [[Грейхоук|града]]', {
      resolve: (t) => v.resolve(t),
      titleOf: (p) => p,
    })
    expect(html).toContain('<span class="unresolved" title="Липсва в трезора">друго</span>')
    expect(html).toContain('>града</a>')
  })
})

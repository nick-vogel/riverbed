import * as lucide from 'lucide-react'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { resolveLucideIcon } from './lucideIcon'

const components = lucide as unknown as Record<string, ComponentType<{ size: number }>>
const markup = (component: ComponentType<{ size: number }>) => renderToStaticMarkup(createElement(component, { size: 20 }))

/** What the page draws from the shapes alone. */
const drawn = async (name: string) => {
  const icon = await resolveLucideIcon(name)
  return icon && markup(lucide.createLucideIcon(icon.name, icon.node))
}

describe('an icon name from the CMS', () => {
  it.each([
    ['a normal name', 'Rss', 'rss'],
    ['an alias', 'AlertTriangle', 'triangle-alert'],
    ['a name with the Icon suffix', 'RssIcon', 'rss'],
    ['a name with the Lucide prefix', 'LucideRss', 'rss'],
    ['a name with digits, which two of the library\'s keys spell', 'ArrowDown01', 'arrow-down-0-1'],
  ])('resolves %s to its shapes', async (_what, name, canonical) => {
    const icon = await resolveLucideIcon(name)
    expect(icon?.name).toBe(canonical)
    expect(await drawn(name)).toBe(markup(components[name]))
  })

  it.each([
    ['an unknown name', 'NoSuchIcon'],
    ['the wrong case', 'rss'],
    ['an empty name', ''],
    ['null', null],
    ['no name', undefined],
    ['a function of the library', 'createLucideIcon'],
    ['the library\'s list of icons', 'icons'],
    ['the component that draws any shapes', 'Icon'],
    ['a name every object has', 'constructor'],
  ])('resolves %s to nothing', async (_what, name) => {
    expect(await resolveLucideIcon(name)).toBeNull()
  })

  // The library's data is the oracle, so an upgrade that renames or drops something fails here.
  it('draws every name the library exports as the library draws it', async () => {
    // The last two are there because the tests load the library as CommonJS. The build does not.
    const notIcons = ['createLucideIcon', 'icons', 'Icon', 'default', 'module.exports']
    const names = Object.keys(components).filter((name) => !notIcons.includes(name))
    expect(names.length).toBeGreaterThan(5000)
    const wrong: string[] = []
    for (const name of names) if ((await drawn(name)) !== markup(components[name])) wrong.push(name)
    expect(wrong).toEqual([])
  })

  it('is found without a search through the whole library', async () => {
    const findAll = async () => {
      for (const name of Object.keys(components)) await resolveLucideIcon(name)
    }
    // The first pass also loads the icon files, so it is not timed.
    await findAll()
    const ms = await cpuMs(async () => {
      await findAll()
      await findAll()
    })
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})

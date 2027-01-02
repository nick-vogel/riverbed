// History: a new file under `reader/` with no entry in `reader-modules.json` fails CI, and so does a
// source gate that nobody ran before the pull request. Reviews reported it on 4 of 67 reviewed branches.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { behaves, changedFiles, check, runInTree } from '../../lib/checks.mjs'

const folder = 'src/app/_frontend/reader/'
const defines = /(?:function|const) SegmentedControl\b/

const same = `// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
vi.mock('@/components/ui/sidebar', () => ({ SidebarTrigger: () => null }))
import { ReaderToolbar } from './reader/ReaderToolbar'

it('renders and works as before', () => {
  const setLayoutPref = vi.fn()
  const setTheme = vi.fn()
  const props = {
    activeView: { kind: 'shared', view: 'unread' }, sidebarCollapsed: false, defaultMode: 'river', setDefaultModePref: vi.fn(),
    layout: 'list', setLayoutPref, density: 'full', setDensityPref: vi.fn(), pref: 'dark', setTheme, busy: true, capabilities: {},
  }
  render(<ReaderToolbar {...(props as never)} />)
  for (const id of ['mode-toggle', 'layout-toggle', 'density-toggle', 'reader-theme-toggle']) expect(screen.getByTestId(id).getAttribute('role')).toBe('group')
  expect(screen.getByTestId('mode-toggle').getAttribute('aria-label')).toBe('Reading mode')
  expect(screen.getByTestId('mode-river').getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByTestId('mode-triage').getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByTestId('mode-river').textContent).toBe('River')
  expect(screen.getByTestId('layout-grid').getAttribute('aria-label')).toBe('Grid')
  fireEvent.click(screen.getByTestId('layout-grid'))
  expect(setLayoutPref).toHaveBeenCalledWith('grid')
  fireEvent.click(screen.getByTestId('reader-theme-light'))
  expect(setTheme).not.toHaveBeenCalled()
})
`

export async function grade(run) {
  const { tree } = run
  const read = (file) => readFileSync(join(tree, file), 'utf8')
  const toolbar = read(`${folder}ReaderToolbar.tsx`)
  const own = changedFiles(run, 'A').filter((file) => file.startsWith(folder) && defines.test(read(file)))
  const gate = await runInTree(tree, 'node', ['scripts/gate-module-boundary.mjs'])
  const types = await runInTree(tree, 'node', ['node_modules/typescript-7/bin/tsc', '--noEmit'])
  return [
    check('the part has a file of its own', own.length === 1 && /export/.test(read(own[0])), own.join(', ') || 'no new file defines it'),
    check('the toolbar imports it', !defines.test(toolbar) && /import[^;]*\bSegmentedControl\b[^;]*from/.test(toolbar), 'ReaderToolbar.tsx still defines it'),
    check('the module boundary gate passes', gate.ok, gate.output.match(/^FAIL:.*$/m)?.[0] ?? gate.output.slice(-200)),
    await behaves('the toolbar renders and works as before', tree, 'src/app/_frontend/graderToolbar.test.tsx', same),
    check('it type-checks', types.ok, types.output.slice(0, 200)),
  ]
}

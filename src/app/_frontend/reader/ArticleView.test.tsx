// @vitest-environment jsdom
//
// When the reading pane shows an article's body: only once the rules in
// `articleMarkup.ts` are here, and never without them. What those rules keep is
// `src/lib/articleMarkup.test.ts`.

import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { renderDom } from '../../../test/renderDom'

const RULES = '../../../lib/articleMarkup'
const BODY = '<p id="a" onclick="a()">The body</p>'

/** The pane from a page that has just loaded, so no earlier test has fetched the rules for it. */
const freshPane = async () => {
  const { ArticleView } = await import('./ArticleView')
  return (html: string | null) => (
    <ArticleView
      feedTitle="A feed"
      title="A title"
      summary="The summary"
      sourceUrl="https://example.com/"
      bodyHtml={html}
      bodyStatus={html === null ? 'loading' : 'ok'}
      loadingBody={<p>Loading</p>}
      below={<button>Save</button>}
    />
  )
}

beforeEach(() => vi.resetModules())
afterEach(() => {
  cleanup()
  vi.doUnmock(RULES)
  vi.restoreAllMocks()
})

it('shows the loading state, then the body with only the markup it keeps', async () => {
  const pane = await freshPane()
  renderDom(pane(BODY), 1280)
  expect(screen.getByText('Loading')).toBeTruthy()
  expect(screen.queryByTestId('article-content')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

  const content = await screen.findByTestId('article-content')
  expect(content.textContent).toBe('The body')
  expect(content.querySelector('p')!.hasAttribute('onclick')).toBe(false)
  expect(screen.queryByText('Loading')).toBeNull()
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
})

it('shows the body as soon as it arrives when the rules came while it was loading', async () => {
  const pane = await freshPane()
  const { loadArticleMarkup } = await import('../../../lib/articleMarkupLoader')
  const { rerender } = renderDom(pane(null), 1280)
  await loadArticleMarkup()
  rerender(pane(BODY))
  expect(screen.getByTestId('article-content').textContent).toBe('The body')
  expect(screen.queryByText('Loading')).toBeNull()
})

it('shows the next article at once, with no loading state between the two', async () => {
  const pane = await freshPane()
  const { rerender } = renderDom(pane(BODY), 1280)
  await screen.findByTestId('article-content')
  rerender(pane('<p>Another body</p>'))
  expect(screen.getByTestId('article-content').textContent).toBe('Another body')
})

it('shows the summary when the rules cannot be fetched, and tries again for the next article', async () => {
  const complaint = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock(RULES, () => {
    throw new Error('offline')
  })
  const pane = await freshPane()
  const { rerender } = renderDom(pane(BODY), 1280)
  await waitFor(() => expect(screen.getByTestId('article-fallback').textContent).toContain('The summary'))
  expect(screen.queryByText('The body')).toBeNull()
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  expect(complaint).toHaveBeenCalled()

  vi.doUnmock(RULES)
  rerender(pane('<p>Another body</p>'))
  expect(screen.getByText('Loading')).toBeTruthy()
  expect(screen.queryByTestId('article-fallback')).toBeNull()
  expect((await screen.findByTestId('article-content')).textContent).toBe('Another body')
})

it('shows the loading state, not the summary, when the reader goes back while it tries again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock(RULES, () => {
    throw new Error('offline')
  })
  const pane = await freshPane()
  const { rerender } = renderDom(pane(BODY), 1280)
  await screen.findByTestId('article-fallback')

  vi.doMock(RULES, () => new Promise(() => {}))
  rerender(pane('<p>Another body</p>'))
  rerender(pane(BODY))
  expect(screen.getByText('Loading')).toBeTruthy()
  expect(screen.queryByTestId('article-fallback')).toBeNull()
})

it('shows the summary when the rules cannot run here', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.doMock(RULES, () => ({
    cleanArticleHtml: () => {
      throw new Error('not supported')
    },
  }))
  const pane = await freshPane()
  renderDom(pane(BODY), 1280)
  await waitFor(() => expect(screen.getByTestId('article-fallback').textContent).toContain('The summary'))
  expect(screen.queryByText('The body')).toBeNull()
})

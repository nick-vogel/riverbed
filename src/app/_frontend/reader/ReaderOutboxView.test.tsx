// @vitest-environment jsdom
//
// The Outbox tells a save that FAILED from one that is only waiting its turn
// (riverbed#8). The assertion contract is `src/test/renderDom.ts`'s.

import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderDom } from '../../../test/renderDom'
import type { OutboxSave } from './adapter'
import { ReaderOutboxView } from './ReaderOutboxView'

afterEach(cleanup)

const save = (id: string, over: Partial<OutboxSave> = {}): OutboxSave => ({
  id,
  itemId: `item-${id}`,
  title: `Story ${id}`,
  why: `Why ${id}`,
  status: 'pending',
  savedAt: new Date().toISOString(),
  feedTitle: 'The Verge',
  faviconUrl: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
  ...over,
})
const FAILED = save('failed', { status: 'error', errorReason: 'The vault is read only.' })

const renderOutbox = (outbox: OutboxSave[], outboxPending = outbox.length) => {
  const onRetry = vi.fn()
  renderDom(
    <ReaderOutboxView
      outbox={outbox}
      outboxPending={outboxPending}
      confirmRemoveId={null}
      setConfirmRemoveId={() => {}}
      onRetry={onRetry}
      onRemove={() => {}}
      onBackToUnread={() => {}}
      capabilities={{}}
    />,
    1280,
  )
  return { onRetry, summary: screen.getByTestId('outbox-summary').textContent }
}

describe('the Outbox summary', () => {
  it('counts failed saves apart from the ones waiting', () => {
    expect(renderOutbox([save('a'), save('b'), FAILED]).summary).toBe('2 waiting to sync · 1 failed')
  })

  it('does not call a failed save waiting when it is the only one', () => {
    expect(renderOutbox([FAILED]).summary).toBe('1 failed')
  })

  it('counts a save whose request is still in flight as waiting', () => {
    expect(renderOutbox([FAILED], 2).summary).toBe('1 waiting to sync · 1 failed')
  })
})

describe('an Outbox entry', () => {
  it('puts a worded Retry and the reason on the failed save only', () => {
    const { onRetry } = renderOutbox([save('a'), FAILED])
    const [waiting, failed] = screen.getAllByTestId('outbox-item')

    expect(within(waiting!).queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(within(failed!).getByText('The vault is read only.')).toBeTruthy()
    fireEvent.click(within(failed!).getByText('Retry'))
    expect(onRetry.mock.calls).toEqual([['failed']])
  })

  it("reads note, then title, then source with the feed's icon", () => {
    renderOutbox([save('a')])
    const entry = screen.getByTestId('outbox-item')
    const text = entry.textContent ?? ''
    const order = ['Why a', 'Story a', 'The Verge'].map((part) => text.indexOf(part))

    expect(order[0]).toBeGreaterThanOrEqual(0)
    expect(order).toEqual([...order].sort((x, y) => x - y))
    expect(within(entry).getByTestId('feed-favicon').parentElement?.textContent).toContain('The Verge')
  })
})

import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'

import { pageClock } from './page-clock.mjs'

// riverbed#74. Page time stands still while a poll the clock fired waits for its
// answer. The page here is a stand-in: CI's unit job has no browser.

const PATH = '/probe'
const poll = () => ({ url: () => `http://localhost${PATH}?cursor=1` })

/** A page whose clock fires one poll, answered 30ms later, when `method` moves it. */
function pageThatPollsOn(method) {
  const page = new EventEmitter()
  const answers = []
  const fire = async () => {
    const request = poll()
    page.emit('request', request)
    setTimeout(() => {
      answers.push(request)
      page.emit('requestfinished', request)
    }, 30)
  }
  page.evaluate = async (fn) => fn()
  page.clock = { install: async () => {}, pauseAt: async () => {}, runFor: async () => {}, resume: async () => {}, [method]: fire }
  return { page, answers }
}

describe('pageClock', () => {
  it('waits in hold() for a poll that stopping the clock fired, before any time counts', async () => {
    const { page, answers } = pageThatPollsOn('pauseAt')
    const clock = await pageClock(page, { path: PATH })
    const elapsedAtAnswer = []
    page.on('requestfinished', () => elapsedAtAnswer.push(clock.elapsed()))
    await clock.hold()
    expect(answers).toHaveLength(1)
    expect(elapsedAtAnswer).toEqual([-1])
    expect(clock.elapsed()).toBe(0)
  })

  it('waits for a poll after a request from before the clock has ended', async () => {
    const { page, answers } = pageThatPollsOn('runFor')
    const clock = await pageClock(page, { path: PATH })
    page.emit('requestfinished', poll())
    await clock.hold()
    await clock.advance(500)
    expect(answers).toHaveLength(1)
  })
})

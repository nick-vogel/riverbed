const paragraph =
  '<p>An ordinary sentence, with a comma and a <a href="/x">link</a>, in a page of prose.</p>\n'

/** A short article page: prose paragraphs and nothing unusual. */
export const ordinaryPage = `<html><head><title>A read</title></head><body><article><h2 class="scroll-mt-40" id="start">Start</h2>${paragraph.repeat(
  20,
)}</article></body></html>`

/** Run `work` and report how many times a 10 ms timer fired while it was going. */
export const countTicksDuring = async <T>(work: () => Promise<T>): Promise<{ result: T; ticks: number }> => {
  let ticks = 0
  const timer = setInterval(() => {
    ticks += 1
  }, 10)
  try {
    return { result: await work(), ticks }
  } finally {
    clearInterval(timer)
  }
}

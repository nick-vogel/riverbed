import { useEffect, useMemo, useState } from 'react'

type Clean = (html: string) => string

// The rules and their library are a file of their own, fetched by the reader and not by
// any public page. `/reader` asks for it as it starts, so it is here before an article is.
let clean: Clean | null = null
let pending: Promise<Clean> | null = null

/** Fetch the article rules once. A failed fetch is not remembered, so the next article tries again. */
export const loadArticleMarkup = (): Promise<Clean> =>
  (pending ??= import('./articleMarkup').then(
    (rules) => (clean = rules.cleanArticleHtml),
    (err: unknown) => {
      pending = null
      throw err
    },
  ))

type ShownArticle = { status: 'loading' | 'failed' } | { status: 'ok'; html: string }

/**
 * The article as the reading pane may show it, or null with no article.
 *
 * With the rules here it answers in the same render, so an article is never on screen
 * for a frame without them and does not flash. Until then it is `loading`, and when they
 * cannot be fetched or cannot run it is `failed`. It never answers with the input.
 */
export const useShownArticle = (html: string | null): ShownArticle | null => {
  const [rules, setRules] = useState<{ clean: Clean | null; failedFor: string | null }>(() => ({
    clean,
    failedFor: null,
  }))
  const activeClean = rules.clean ?? clean
  const failed = html !== null && rules.failedFor === html
  const waiting = html !== null && !activeClean

  useEffect(() => {
    if (!waiting) return
    let gone = false
    loadArticleMarkup().then(
      (loaded) => !gone && setRules({ clean: loaded, failedFor: null }),
      (err: unknown) => {
        console.error('the article rules did not load', err)
        if (!gone) setRules({ clean: null, failedFor: html })
      },
    )
    return () => {
      gone = true
      setRules((last) => (last.failedFor === null ? last : { ...last, failedFor: null }))
    }
    // `html` too: another article is another try.
  }, [waiting, html])

  return useMemo(() => {
    if (html === null) return null
    if (!activeClean) return { status: failed ? 'failed' : 'loading' }
    try {
      return { status: 'ok', html: activeClean(html) }
    } catch (err) {
      console.error('the article could not be cleaned', err)
      return { status: 'failed' }
    }
  }, [html, activeClean, failed])
}

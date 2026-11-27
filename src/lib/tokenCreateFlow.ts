import type { CreateTokenResult } from './tokenCreate'

// The ORCHESTRATION around a token create: what to do with the result once it
// arrives, and — the hard part — whether it still belongs to the dialog the
// user is looking at.
//
// **Why this is extracted rather than inline.** Two round-2 review findings
// landed on this exact code while it lived inside a 4,900-line component: the
// staleness guard was testing the wrong condition, and neither it nor the
// `loadSettings` placement could be pinned by a test. Reverting either left the
// whole suite green. `tokenCreate.ts` had already shown the shape of the
// answer, so the flow follows it: pass the effects in, return what happened.

type TokenCreateFlowDeps = {
  create: (label: string) => Promise<CreateTokenResult>
  /** Refreshes the token list behind the dialog. */
  loadSettings: () => Promise<unknown>
  /**
   * The CURRENT dialog generation, read after the await.
   *
   * **A generation counter, not a "is the dialog closed" check**, and the
   * difference is a real defect. The first attempt asked
   * `tokenStepRef.current === null`, which is false again the moment the user
   * reopens the dialog — so the natural slow-network sequence (create, cancel
   * because it hangs, click Create again to retry) let the FIRST request's
   * token appear in the SECOND dialog, under the first one's name, wiping what
   * the user was typing. A counter bumped on every open and every close cannot
   * be fooled by a reopen: the value simply never comes back.
   */
  generation: () => number
  onReveal: (revealed: { token: string; label: string }) => void
  onError: (message: string) => void
}

type TokenCreateFlowOutcome = {
  /** True when the token was shown to the user. */
  revealed: boolean
  /** True when the list behind the dialog was refreshed successfully. */
  refreshed: boolean
  /** True when the result arrived after the user had moved on. */
  stale: boolean
}

/**
 * @param startGeneration `deps.generation()` captured BEFORE the call.
 */
export const runCreateTokenFlow = async (
  deps: TokenCreateFlowDeps,
  label: string,
  startGeneration: number,
): Promise<TokenCreateFlowOutcome> => {
  const result = await deps.create(label)
  const stale = deps.generation() !== startGeneration

  if (!result.ok) {
    // A failure the user has walked away from is not worth reporting: the
    // message would render in a dialog they reopened for something else.
    if (!stale) deps.onError(result.error)
    return { revealed: false, refreshed: false, stale }
  }

  // Reveal BEFORE refreshing the list: the secret is the thing the user is
  // waiting on, and it must not sit behind a list fetch.
  if (!stale) deps.onReveal({ token: result.token, label })

  // Refresh EVEN WHEN STALE, and this is the point. A cancelled-but-succeeded
  // create still minted a real credential on the server. If the list is not
  // refreshed, that token exists and the user cannot see it, so they cannot
  // revoke it — an invisible live credential, which is worse than the extra
  // fetch.
  //
  // Its failure is swallowed on purpose and NEVER routed to onError. Folding it
  // into the create's error handling (as the first version did) meant a network
  // blip on the list fetch rendered "Could not create that token" underneath
  // the token it had just created, and the natural response to that is to close
  // and create a duplicate.
  const refreshed = await deps
    .loadSettings()
    .then(() => true)
    .catch(() => false)

  return { revealed: !stale, refreshed, stale }
}

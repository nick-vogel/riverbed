// Optimistic-mutations gate — source-shape checks, no server or browser needed.
//
// ⚠ EVERY ASSERTION IN THIS FILE READS TYPESCRIPT SOURCE, AND THAT IS THE POINT
// (re-judged under RVBD #106). The rules here are about WHICH MODULE holds a
// route literal and WHICH FUNCTION issues a request, and a running product is
// silent on both: the same URL is fetched with the same body whether the call
// came through the helper or straight out of `reader.tsx`, so no browser, no
// beacon and no built bundle can tell a compliant tree from a bypassing one. The
// bypass is a property of the code, and the code is the only instrument for it.
// The three AC 21 checks are AST-parsed rather than grepped for the same reason
// the block below them gives at length.
//
// Phase 1 adds the AC 7 check below. Phase 3 extends THIS file with AC 21's
// three AST checks; keep the failure/ok helpers shared.
//
// AC 7: every mark call site routes through the helper, which is enforced
// structurally rather than by counting call sites — the route literal must have
// left the component tree entirely. A helper that merely wrapped the existing
// inline fetch would satisfy a call-site count and still leave `reader.tsx`
// able to talk to the route directly.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { emDashVerdicts } from './lib/emdash-oracle.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { precondition } from './lib/precondition.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

let failures = 0
const fail = (msg) => {
  failures += 1
  console.error(`FAIL: ${msg}`)
}
const ok = (msg) => console.log(`ok: ${msg}`)

const ROOT = process.cwd()
const CLIENT_TREE = 'src/app/_frontend'

// The allow-list is PATHS, not a description like "the helper's module". If a
// later phase moves a transport, this list changes in the same commit and the
// gate is re-run.
//
// ⚠ Re-pointed at `readerRoutePaths.ts`, NOT at the adapter (demo-parity phase 1,
// step 3). `reader/mutationTransports.ts` was split three ways, and this check is
// about where the route LITERAL is declared, not about where the request is
// made. The literal now lives in `readerRoutePaths.ts`; the adapter imports the
// constant and holds no literal of its own, so allow-listing the adapter instead
// would fail half two ("the literal does NOT occur in the allow-list") while the
// code was entirely correct — and the reflex when a gate fails on correct code is
// to loosen the gate.
const ALLOWED = ['src/app/_frontend/readerRoutePaths.ts']

// Match the exact quoted literal, NOT a substring: a bare substring match would
// also hit the out-of-scope '/app-items/mark-all'.
//
// Scope is the client tree, deliberately. The literal legitimately occurs 14
// times across src/ (12 in the generated src/routeTree.gen.ts, once in the
// route definition src/app/app-items.mark.ts), so a repo-wide "exactly once"
// assertion could never pass — and a gate that cannot pass gets loosened into
// one that cannot fail.
const ROUTE_LITERALS = ["'/app-items/mark'", '"/app-items/mark"', '`/app-items/mark`']

const walk = (dir) => {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx|js|jsx)$/.test(entry)) out.push(full)
  }
  return out
}

// Comments are stripped BEFORE counting, and that is not tidiness. The first
// version counted them, which made half two below satisfiable by prose: delete
// `sendMark`'s body entirely, keep this file's header comment, and the
// "the literal is present in the allowed transport" check still printed ok —
// the exact vacuity that check exists to close. Stripping also means a comment
// elsewhere in the client tree that merely NAMES the route is not a violation.
const stripComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const countIn = (text) => {
  const code = stripComments(text)
  return ROUTE_LITERALS.reduce((total, literal) => total + code.split(literal).length - 1, 0)
}

const files = walk(join(ROOT, CLIENT_TREE))
const offenders = []
let allowedOccurrences = 0

for (const file of files) {
  const rel = relative(ROOT, file)
  const hits = countIn(readFileSync(file, 'utf8'))
  if (hits === 0) continue
  if (ALLOWED.includes(rel)) allowedOccurrences += hits
  else offenders.push(`${rel} (${hits})`)
}

// Half one: the literal is gone from the client tree.
if (offenders.length === 0) {
  ok(`AC 7: '/app-items/mark' occurs nowhere under ${CLIENT_TREE}/ outside ${ALLOWED.join(', ')}`)
} else {
  fail(
    `AC 7: '/app-items/mark' still occurs under ${CLIENT_TREE}/ outside the allow-list: ${offenders.join(', ')}`,
  )
}

// Half two, and it is not optional. A check that only counts ABSENCES passes
// vacuously against a tree where the feature was deleted, or where the allowed
// file was renamed and the literal went with it.
if (allowedOccurrences > 0) {
  ok(`AC 7: the literal is present in the allowed transport (${allowedOccurrences} occurrence(s))`)
} else {
  fail(
    `AC 7: the literal does NOT occur in ${ALLOWED.join(', ')} — the check above is passing vacuously`,
  )
}

// Half three: the allow-listed file must actually exist. A typo'd path would
// otherwise turn half two's failure into a confusing "not present" rather than
// "you named a file that isn't there".
//
// A precondition (`scripts/lib/precondition.mjs`): `ALLOWED` is this gate's own
// list, so its paths resolving says nothing about the product. A typo aborts the
// run, which is the loud version of the message this block already wanted to give.
for (const allowed of ALLOWED) {
  precondition(existsSync(join(ROOT, allowed)), `AC 7: the allow-listed path exists (${allowed}) — fix the list, not the gate`)
}

// AC 21 — the mechanical oracle: every converted site goes through the helper.
//
// ⚠ EVERY CHECK IS FUNCTION-SCOPED AND AST-PARSED, and none may be a file-wide
// or repo-wide literal count. Two of the three routes are ALSO used by an
// out-of-scope call site that legitimately keeps its own `fetch`:
// `removeSave`'s Undo re-save on `/app-save`, and `createFolderAndMove` plus
// `deleteFolder`'s Undo on `/api/subscriptions/:id`. A count could only ever be
// wrong.
//
// `/api/users/:id` no longer has such a site: RVBD #116 moved
// `setPasskeyPromptFlag`'s request to `sendPasskeyPromptFlag` in the adapter,
// which is a transport this file DERIVES rather than a `fetch` it must excuse.
// The function-scoped rule does not relax for that, because the other two
// routes still need it.
//
// "Direct `fetch`" means a `fetch` on the function's OWN path, outside a
// callback passed to the helper. `mutatorRef.current!.mutate({ send: () =>
// fetch(...) })` PASSES everywhere: the transport belongs in `send`. That is
// implemented by skipping the entire `.mutate(...)` subtree, so anything inside
// any of its hooks is exempt by construction rather than by a list of hook
// names that could drift.
//
// ⚠ THE ALL-FOUND REQUIREMENT IS NOT OPTIONAL. A lookup that matches nothing
// passes vacuously, and that is not hypothetical here: `setThemePref`, a name
// that has never existed in this codebase, sat in an approved draft of this AC
// and would have made the whole settings check pass against nothing.
{
  const ts = (await import('typescript')).default
  const readerPath = 'src/app/_frontend/reader.tsx'
  const source = ts.createSourceFile(
    readerPath,
    readFileSync(join(ROOT, readerPath), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  )

  // Every function declared as `const NAME = (…) => …` or `function NAME(…)`,
  // anywhere in the file. Scoped to reader.tsx deliberately: `setTheme` also
  // exists in `DemoPage.tsx` and `providers/Theme/index.tsx`, and a repo-wide symbol
  // search would grade the wrong function.
  const found = new Map()
  const collect = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) found.set(node.name.text, init)
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      found.set(node.name.text, node)
    }
    ts.forEachChild(node, collect)
  }
  collect(source)

  // Walks a function body and reports what the checks need: whether the helper
  // was invoked, every mention of `fetch` on the function's own path, every
  // forbidden transport call that bypassed the helper, and every bare identifier
  // call it made (so a check can require a positive one).
  //
  // ⚠ THREE PROPERTIES HERE WERE ADDED AFTER A REVIEW EXECUTED THE WALKER AND
  // GOT IT TO PASS BROKEN CODE. Each is a real hole that was demonstrated, not a
  // theoretical one, and none of the five recorded mutants had probed them:
  //
  //   1. It matched only a BARE `fetch` identifier CALL, so
  //      `await window.fetch('/api/subscriptions/…', { method: 'PATCH' })` on
  //      `moveFeed`'s own path reported zero direct fetches and check 3 passed.
  //      Now ANY identifier named `fetch` counts, called or not — which also
  //      catches `globalThis.fetch`, `self.fetch` and an alias
  //      (`const f = fetch`), none of which a call-shape matcher can see.
  //   2. It skipped the ENTIRE `.mutate(...)` subtree, but `key` and `intent`
  //      are NOT callbacks — they are evaluated eagerly at call time, on the
  //      function's own path. `intent: await fetch('/api/leak').then(…)` was
  //      invisible. Now only FUNCTION-VALUED properties are skipped, which is
  //      what AC 21 actually says ("outside a callback passed to the helper").
  //   3. Nothing required a POSITIVE call for the settings family, and
  //      `mutatePref` — the function that performs the conversion for layout,
  //      density and default mode — was not graded at all. A hand-rolled
  //      `setLayoutPref` with its own apply/rollback pair and no helper anywhere
  //      passed while the gate printed "every graded function routes through the
  //      helper". Every graded function now carries a positive requirement.
  const inspect = (fn, forbiddenNames) => {
    let helperInvoked = false
    const fetchMentions = []
    const bypasses = []
    const calledNames = new Set()

    const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1

    // PASS A — the names this function hands to `.mutate` as hooks by
    // REFERENCE rather than inline (`const send = () => fetch(…)` then
    // `mutate({ …, send })`). Their bodies are as exempt as an inline arrow's;
    // without this the `fetch` rule below fails code AC 21 explicitly blesses,
    // and a gate that fails correct code is the one that gets loosened.
    const hookNames = new Set()
    const collectHooks = (node) => {
      if (ts.isCallExpression(node)) {
        const c = ts.isNonNullExpression(node.expression) || ts.isParenthesizedExpression(node.expression) ? node.expression.expression : node.expression
        if (ts.isPropertyAccessExpression(c) && c.name.text === 'mutate') {
          for (const arg of node.arguments) {
            if (!ts.isObjectLiteralExpression(arg)) continue
            for (const prop of arg.properties) {
              if (ts.isShorthandPropertyAssignment(prop)) hookNames.add(prop.name.text)
              else if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.initializer)) hookNames.add(prop.initializer.text)
            }
          }
        }
      }
      ts.forEachChild(node, collectHooks)
    }
    collectHooks(fn.body ?? fn)

    const visit = (node) => {
      // A hook declared above the `.mutate` call and passed by name. Skipped
      // whole, exactly as an inline arrow is.
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        hookNames.has(node.name.text) &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
      ) {
        return
      }

      // Any mention of `fetch`, not merely a call to it. `window.fetch(...)`
      // reaches here as the `.name` of a property access, and an alias reaches
      // it as a plain reference.
      if (ts.isIdentifier(node) && node.text === 'fetch') fetchMentions.push(lineOf(node))

      if (ts.isCallExpression(node)) {
        const callee = node.expression
        // ⚠ A PROPERTY ACCESS ending in `.mutate`, not a bare identifier call.
        // The helper is `createMutator()` held in a ref, so every real call site
        // reads `mutatorRef.current!.mutate(...)`. A matcher looking for
        // `mutate(...)` matches NOTHING in this codebase: it would report
        // "does not invoke the helper" for correctly converted code, and the
        // reflex when a gate fails on code you believe is correct is to loosen
        // the gate. Non-null assertions and parentheses are unwrapped first.
        const bare = ts.isNonNullExpression(callee) || ts.isParenthesizedExpression(callee) ? callee.expression : callee
        if (ts.isPropertyAccessExpression(bare) && bare.name.text === 'mutate') {
          helperInvoked = true
          for (const arg of node.arguments) {
            if (!ts.isObjectLiteralExpression(arg)) {
              visit(arg)
              continue
            }
            for (const prop of arg.properties) {
              // A hook. Its contents are exempt by design: the transport
              // belongs in `send`.
              if (ts.isMethodDeclaration(prop)) continue
              if (ts.isPropertyAssignment(prop)) {
                const init = prop.initializer
                if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) continue
                visit(init)
                continue
              }
              visit(prop)
            }
          }
          return
        }
        // ⚠ The RIGHTMOST name, so a namespace import counts. The `fetch` rule
        // above already learned this lesson; the bypass rule did not get the
        // same treatment and `await transports.sendUserPref(...)` sailed through
        // a function that also carried a decoy `.mutate` call — a shape that is
        // not even contrived, since a function may legitimately route one write
        // through the helper and hand-roll a second.
        const named = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null
        if (named) {
          if (ts.isIdentifier(callee)) calledNames.add(named)
          if (forbiddenNames.includes(named)) bypasses.push(`${named} at :${lineOf(node)}`)
          // ⚠ CALLING a hook yourself is not "passing it to the helper". The
          // skip above exempts a hook's BODY, which is correct — but without
          // this line the exemption also covered invoking it directly, so
          // `const send = () => fetch(…)` followed by `await send()` AND a
          // `.mutate({ …, send })` call passed every check: the un-wrapped PATCH
          // was invisible and the decoy satisfied the positive obligation. It
          // also catches an unrelated inner declaration that happens to share a
          // hook's name, since the skip matches on name rather than on scope.
          if (hookNames.has(named)) bypasses.push(`calls its own hook \`${named}\` directly at :${lineOf(node)}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(fn.body ?? fn)
    return { helperInvoked, fetchMentions, bypasses, calledNames }
  }

  // The complete list of graded functions. Nine, and the count is asserted
  // below rather than assumed: an earlier draft of this AC said seven.
  // ⚠ EVERY graded function carries a POSITIVE requirement — either it invokes
  // the helper itself, or it must reach the function that does. Without one, a
  // check is pure absence: an emptied body satisfies "contains no fetch" and the
  // gate reports it as routing through the helper. That was demonstrated against
  // this file, not imagined.
  const GRADED = {
    // Check 1 — save. `runSave` is the one that holds the mutate/fetch boundary;
    // phase 2 split the save and left `doSave` as validation plus a delegation.
    // Grading `doSave` alone would pass vacuously. Both are graded because Retry
    // calls `runSave` directly, bypassing `doSave`.
    doSave: { check: 'save', mustCall: 'runSave' },
    runSave: { check: 'save', mustInvokeHelper: true },
    // Check 2 — settings. The name is `setTheme`, NOT `setThemePref`. Theme
    // calls the helper directly because its rollback is asymmetric over key
    // absence; the other three delegate to `mutatePref`, which is therefore
    // graded too and is where their conversion actually lives.
    setTheme: { check: 'settings', mustInvokeHelper: true },
    mutatePref: { check: 'settings', mustInvokeHelper: true },
    setLayoutPref: { check: 'settings', mustCall: 'mutatePref' },
    setDensityPref: { check: 'settings', mustCall: 'mutatePref' },
    setDefaultModePref: { check: 'settings', mustCall: 'mutatePref' },
    // Check 3 — feed management. `feedManageActions` is NOT forbidden outright:
    // forbidding it would force the reader to duplicate the subscription PATCH,
    // which is the drift that module prevents. Only an UNWRAPPED call fails.
    renameFeed: { check: 'feeds', mustInvokeHelper: true },
    renameFolder: { check: 'feeds', mustInvokeHelper: true },
    moveFeed: { check: 'feeds', mustInvokeHelper: true },
  }
  // ⚠ DERIVED FROM THE TRANSPORT MODULES, never hand-listed. A call to one of
  // these on a graded function's own path (rather than inside a hook) is the
  // helper being bypassed.
  //
  // The hand-maintained version of this list claimed in its own comment to be
  // "every transport in the client tree" with no mechanism behind the claim, and
  // it was already wrong once (`sendUserPref` was missing). The realistic drift
  // is not a typo, it is someone adding a transport and calling it directly: the
  // list silently does not cover the new name, and the graded set's
  // `EXPECTED_GRADED` anti-drift check has no counterpart here. So the names are
  // parsed out of the modules that define them.
  // ⚠ `reader/mutationTransports.ts` became `readerServerAdapter.ts` in
  // demo-parity phase 1 step 3. `src/lib/feedManageActions.ts` STAYS in this
  // list: dropping it would stop `renameSubscription` and
  // `moveSubscriptionFolder` being forbidden names, and those two are exactly
  // the unwrapped calls check 3 exists to catch.
  const transportSources = ['src/app/_frontend/readerServerAdapter.ts', 'src/lib/feedManageActions.ts']
  const BYPASS_NAMES = []
  for (const rel of transportSources) {
    const mod = ts.createSourceFile(rel, readFileSync(join(ROOT, rel), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const isExported = (node) => (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export) !== 0
    /**
     * Does this function's own body reach the NETWORK?
     *
     * ⚠ THE THIRD CONDITION (RVBD #140), AND THE COMMENT BELOW CLAIMS IT. Without
     * it, "exported and async" also derives anything merely SHAPED like a
     * transport, which is harmless only while every other such export is
     * synchronous. `jsonOrThrow` is the counter-example: exported, async, and it
     * issues no request, because it reads a response a transport already has. It
     * must not join the bypass set, because it is the wrapper every transport is
     * supposed to call, so this check's own failure message applies to itself and
     * the DERIVATION moves rather than the count.
     */
    const issuesRequest = (fn) => {
      let found = false
      const walk = (node) => {
        if (found) return
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') found = true
        else ts.forEachChild(node, walk)
      }
      walk(fn)
      return found
    }
    const collectExports = (node) => {
      // An exported async function that performs a request. Key BUILDERS
      // (`markKey`, `userPrefKey`) and pure reconcilers (`restoreRemovedRow`,
      // `markCountDelta`) are not transports and must not be forbidden — a
      // graded function calls them on its own path legitimately.
      if (ts.isFunctionDeclaration(node) && node.name && isExported(node)) {
        const isAsync = node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
        if (isAsync && issuesRequest(node)) BYPASS_NAMES.push(node.name.text)
      }
      // ⚠ AND the exported-const-arrow form, because that is not a hypothetical
      // style someone might adopt — it is already how half of both modules is
      // written (`userPrefKey`, `subscriptionKey`, `folderNameKey`,
      // `subscriptionRoute`). A transport written that way was silently absent
      // from the bypass list. `async` is still required, which is what keeps the
      // synchronous key builders out.
      if (ts.isVariableStatement(node) && isExported(node)) {
        for (const decl of node.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
          const init = decl.initializer
          if (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init)) continue
          if (init.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) && issuesRequest(init)) BYPASS_NAMES.push(decl.name.text)
        }
      }
      ts.forEachChild(node, collectExports)
    }
    collectExports(mod)
  }
  // ⚠ An EXACT count, not a floor, for the reason `EXPECTED_GRADED` is exact: a
  // floor cannot detect a DECREASE. At `>= 6` with eight derived there were two
  // units of slack, so converting two transports to a shape the derivation
  // missed would drop both from the bypass list and still pass. Update this
  // deliberately when a transport is added or removed.
  //
  // ⚠ 8 → 19 in demo-parity phase 1 step 3, and the increase is a MOVE, not new
  // network surface. `readerServerAdapter.ts` took the four `send*` transports
  // from `reader/mutationTransports.ts` AND the eleven read/write operations
  // that `reader.tsx` used to perform with inline `fetch` calls, so eleven
  // requests that this derivation could never see are now named exports it
  // can.
  //
  // ⚠ 19 → 18 in feed-add & crawl-signal phase 3 step 4, and this one IS a
  // removal: the sidebar dot subsystem retired, `sendDotsSeen` went with it, and
  // the count follows the DERIVATION down.
  //
  // The count is the sum of the transports each module exports. Re-derived
  // 2027-01-01, 21 + 4:
  //
  //   readerServerAdapter.ts (21) — sendMark, sendSave, sendUserPref,
  //     sendFolderRename, fetchUnread, fetchSidebar, fetchRecentlyRead, fetchOutbox,
  //     fetchAllFolders, sendMarkAll, sendMarkAllUndo, clearSaveSyncError,
  //     deleteSave, resaveFromOutbox, openItemContent, fetchCurrentUser,
  //     sendPasskeyPromptFlag, fetchApiTokens, fetchCaptureTemplate,
  //     saveCaptureTemplate, sendContentTokenNudgeDismissal
  //   feedManageActions.ts (4) — renameSubscription, moveSubscriptionFolder,
  //     unsubscribeFeed, refreshFeedNow
  //
  // The derived set doubles as the FORBIDDEN-BYPASS set, so each move widens
  // what the three checks below catch: a graded function that reaches for
  // `fetchOutbox` on its own path now fails, where the same call was invisible
  // while it was an inline `fetch` inside `reader.tsx`. All three checks pass
  // against the tree at the time of this edit, so nothing was loosened to
  // accommodate the wider set.
  const EXPECTED_TRANSPORTS = 25
  if (BYPASS_NAMES.length === EXPECTED_TRANSPORTS) {
    ok(`AC 21: ${BYPASS_NAMES.length} transports derived from their modules (${BYPASS_NAMES.join(', ')})`)
  } else {
    fail(
      `AC 21: derived ${BYPASS_NAMES.length} transport(s) from ${transportSources.join(' + ')}, expected ${EXPECTED_TRANSPORTS} (${BYPASS_NAMES.join(', ') || 'none'}). If a transport was added, update the count; if one VANISHED, fix the DERIVATION, never the count.`,
    )
  }
  // doSave, runSave, setTheme, mutatePref, the three delegating settings
  // setters, and the three feed functions. Named out rather than counted by
  // hand: this constant was briefly 11 and the check above caught it.
  const EXPECTED_GRADED = 10

  const names = Object.keys(GRADED)
  const missing = names.filter((name) => !found.has(name))

  // Both are preconditions (`scripts/lib/precondition.mjs`): each interrogates
  // this gate's own `GRADED` list — that its keys resolved to functions, and that
  // it still holds the number declared beside it — never the product. Every check
  // below is meaningless if a name did not resolve, so an abort is the right
  // failure.
  precondition(
    missing.length === 0,
    `AC 21: ${missing.length} graded function(s) do NOT resolve in ${readerPath}: ${missing.join(', ')} — every check below them would pass vacuously. Fix the NAME, never the check.`,
  )
  precondition(
    names.length === EXPECTED_GRADED,
    `AC 21: expected ${EXPECTED_GRADED} graded functions, the list holds ${names.length} — update the count deliberately`,
  )

  const problems = { save: [], settings: [], feeds: [] }
  for (const [name, spec] of Object.entries(GRADED)) {
    // `found` holds every key of `GRADED` on any path that reaches this loop, so
    // `fn` is always a function and needs no guard.
    const fn = found.get(name)
    const { helperInvoked, fetchMentions, bypasses, calledNames } = inspect(fn, BYPASS_NAMES)
    if (fetchMentions.length) problems[spec.check].push(`${name} reaches \`fetch\` on its own path at :${fetchMentions.join(', :')}`)
    if (spec.mustInvokeHelper && !helperInvoked) problems[spec.check].push(`${name} does NOT invoke the helper`)
    if (spec.mustCall && !calledNames.has(spec.mustCall)) problems[spec.check].push(`${name} does NOT call ${spec.mustCall}`)
    if (bypasses.length) problems[spec.check].push(`${name} bypasses the helper: ${bypasses.join(', ')}`)
  }

  const report = (key, label) => {
    if (problems[key].length === 0) ok(`AC 21 (${label}): every graded function routes through the helper`)
    else fail(`AC 21 (${label}): ${problems[key].join('; ')}`)
  }
  report('save', 'check 1, save')
  report('settings', 'check 2, settings')
  report('feeds', 'check 3, feed management')
}

// AC 22: no new user-facing string carries an em-dash.
//
// THE ORACLE IS `lib/emdash-oracle.mjs`, and it lives there rather than here for
// one reason: a verdict this load-bearing is worth proving rather than trusting,
// and a verdict reachable only by running this gate over this checkout can only
// ever be proven against this checkout's own history. As a function taking a
// checkout root it can be aimed at a purpose-built repository whose branch shape
// is known, which is what `gate-emdash-oracle.mjs` does to it: a branch that
// touches only documentation, a branch that changed nothing, a base that cannot
// be resolved, a positive control made empty on purpose. Every reason the check
// has the shape it has moved with the code, unabridged.
//
// What this block owes the module is the AC label, because the module has no
// opinion about which acceptance criterion it is serving.
{
  for (const verdict of emDashVerdicts({ root: ROOT })) {
    if (verdict.ok) ok(`AC 22: ${verdict.message}`)
    else fail(`AC 22: ${verdict.message}`)
  }
}

if (failures > 0) {
  console.error(`\n${failures} failure(s)`)
  process.exit(1)
}
console.log('\ngate-optimistic-sources: PASS')

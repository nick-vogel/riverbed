// The reader's route paths, and the ONLY declaration site for any of them.
//
// Six values, zero imports, zero behaviour: two constants and four builders.
// Nothing here performs a request, so this module is safe for anything to
// import, including a manifest module under `reader/` that AC 4(a) forbids from
// reaching the network.
//
// WHY THIS FILE EXISTS AT ALL (demo-parity phase 1, step 3)
//
// `reader/mutationTransports.ts` used to hold the route literals, the key
// builders, the `send*` transports and two pure reconcilers in one file. That
// worked while `reader.tsx` was the only consumer. It stops working the moment
// the reading surface becomes modules: a module that needs `markKey` to build a
// coalescing key would have had to import a file that also performs `fetch`,
// and `scripts/measure-module-graph.mjs` measures the TRANSITIVE graph, so the
// module would report as reaching the network whether or not it ever called
// anything.
//
// The split is THREE ways rather than two, and that was a measurement, not a
// preference. `measure-module-graph.mjs` reported `mutationTransports.ts`
// reaching `fetch` by two distinct routes: four call sites of its own, and four
// more in `src/lib/feedManageActions.ts`, which it imports for
// `subscriptionRoute`. A two-way split into "keys" and "transports" would have
// left the keys module importing `feedManageActions.ts` for that one route
// string and STILL reaching `fetch`. Hoisting the route paths into their own
// leaf is what actually cuts the edge.
//
// ⚠ WHY THIS LIVES IN `src/app/_frontend/` AND NOT IN `src/lib/`, which is where
// a pure path module otherwise belongs. `scripts/gate-optimistic-sources.mjs`
// walks `CLIENT_TREE = 'src/app/_frontend'` ONLY, and its AC 7 check has two
// halves: the `'/app-items/mark'` literal must occur nowhere in that tree
// outside its allow-list, AND at least once INSIDE it. That second half is the
// anti-vacuity check, and it is not decoration: without it the gate passes
// against a tree where the feature was deleted. Move this file to `src/lib/` and
// the literal leaves the walked tree entirely, so the gate fails outright with
// "the check above is passing vacuously" — correctly, because it would be.
//
// It is deliberately NOT under `reader/`, so it is not a manifest module. The
// manifest is the reading surface; this is a constants leaf that
// `src/lib/feedManageActions.ts` also imports.

// The mark route. Its text exists ONCE, here, and `markKey` builds the
// coalescing key from the same constant, so the key and the request cannot drift
// apart. Before the key builder existed, `reader.tsx` built the key from its own
// copy of the path as a template string, which the AC 7 gate deliberately cannot
// see (it matches the exact quoted literal), so a drift would have gone
// unnoticed by every check in the repo.
export const MARK_ROUTE = '/app-items/mark'

// The save route. Same reason as `MARK_ROUTE`, with ONE documented difference:
// `/app-save` legitimately still appears in `reader.tsx`, because the
// out-of-scope `removeSave` Undo re-save keeps its own `fetch`. So unlike the
// mark route there is no repo-wide zero-occurrence assertion for it, and AC 21's
// check is function-scoped for exactly that reason.
export const SAVE_ROUTE = '/app-save'

// Payload's REST endpoint for a user document. Two transports write through it
// and they do NOT share a contract: `sendUserPref` carries the four optimistic
// preferences, and `sendPasskeyPromptFlag` carries the account view's two prompt
// flags server-first, painting only after a 2xx. Both live in
// `readerServerAdapter.ts`, so AC 21's check for this route grades functions
// rather than counting occurrences.
export const userRoute = (userId: string): string => `/api/users/${userId}`

// Payload's REST endpoint for a subscription.
//
// ⚠ This is the declaration that used to live in `src/lib/feedManageActions.ts`,
// and moving it is the whole point of the three-way split. That module performs
// four `fetch` calls; while it owned this string, anything needing the string
// had to import the module and inherited its network edge. It now imports the
// string from here instead, so the edge points OUT of the network module rather
// than into it.
export const subscriptionRoute = (subscriptionId: string): string => `/api/subscriptions/${subscriptionId}`

// Payload's REST endpoint for a folder.
export const folderRoute = (folderId: string): string => `/api/folders/${folderId}`

// Payload's REST endpoint for a capture template, and for the collection itself
// when no id is given.
//
// ⚠ THE ID IS OPTIONAL BECAUSE THE COLLECTION ROUTE IS A REAL TARGET, not a
// fallback. The user owns at most one row, so the capture-template editor reads
// the collection with `limit=1`, POSTs to the collection when the row does not
// exist yet, and PATCHes the document once it does. Three requests, one string,
// which is the rule the rest of this file states: `readerServerAdapter.ts` held
// the document path twice and the collection path twice, and four copies of one
// route in one file is the drift this module exists to prevent.
export const captureTemplateRoute = (templateId?: string | null): string =>
  templateId ? `/api/capture-templates/${templateId}` : '/api/capture-templates'

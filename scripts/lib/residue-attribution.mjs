// WHICH GATE A SURVIVING ROW BELONGS TO, AND NOTHING ELSE.
//
// `scripts/measure-gate-residue.mjs` runs every gate in turn against one
// database and asks, after each one, which rows appeared and survived
// `purge-gate-residue.mjs --apply`. This module holds the two properties that
// make that question answerable, with no database and no child process:
//
//   1. THE INSTRUMENT IS PROVEN BEFORE A SINGLE ROW IS TRUSTED. The purge is
//      what turns "rows this gate wrote" into "rows this gate LEAKED". A purge
//      that never started deletes nothing, so every fixture row reads as
//      residue. That happened for real on the first smoke run: 24 rows of leak
//      that were one instrument throwing on a part set of the lane variables.
//      A silent failure of a measuring instrument reads as a MAXIMAL result, so
//      this module runs the purge once up front and refuses the whole run when
//      it fails.
//
//   2. EACH GATE'S POST-PURGE SNAPSHOT IS THE NEXT GATE'S BASELINE. Without
//      that, every gate after the first leak inherits every earlier leak and the
//      report names all 120 of them. With it, a row belongs to the gate that ran
//      while it appeared.
//
// Both properties are proven in `residue-attribution.test.mjs` BY BEING MADE TO
// FAIL: one test hands this module a purge that cannot run and asserts no gate
// is measured, and one test computes the answer a non-advancing baseline would
// give and asserts it is the wrong one. A safety property that has never been
// observed to fail has not been shown to work.
//
// The effects are INJECTED rather than imported, which is what lets both proofs
// run in vitest in milliseconds against no database at all. The instrument keeps
// the mongo client, the child processes and the lane environment; this module
// keeps the order of operations.

/**
 * A snapshot is a Map of collection name -> Map of id string -> the raw id.
 *
 * The string keys are what compare reliably: a Payload id is an `ObjectId`,
 * Better Auth's is a plain string, and `ObjectId` equality is not `===`. The raw
 * id is kept as the value because a follow-up Mongo query needs it back.
 *
 * @typedef {Map<string, Map<string, unknown>>} Snapshot
 */

/**
 * The ids present in `after` that were not present in `before`, by collection.
 *
 * A collection that gained nothing is absent from the result, so an empty object
 * is the same statement as "this gate left nothing behind".
 *
 * @param {Snapshot} before
 * @param {Snapshot} after
 * @returns {Record<string, unknown[]>}
 */
export const addedIds = (before, after) => {
  const added = {}
  for (const [name, ids] of after) {
    const had = before.get(name) || new Map()
    const fresh = [...ids.keys()].filter((id) => !had.has(id)).map((id) => ids.get(id))
    if (fresh.length) added[name] = fresh
  }
  return added
}

/**
 * Thrown when the purge cannot run, which is the one condition that invalidates
 * every number this instrument would go on to produce.
 *
 * A named class rather than a bare `Error` so the caller can tell "the
 * instrument is broken" from "a gate threw", and report the first as a refusal
 * instead of as a result.
 */
export class InstrumentUnproven extends Error {
  /** @param {string} detail whatever the purge said on its way out */
  constructor(detail) {
    super('purge-gate-residue.mjs --apply does not run in this environment')
    this.name = 'InstrumentUnproven'
    this.detail = detail
  }
}

/**
 * Run each gate, purge after it, and attribute what survives to that gate.
 *
 * ⚠ **THE PURGE RUNS ONCE BEFORE THE BASELINE SNAPSHOT AS WELL**, and that run
 * is also the proof required by property 1 above. Seeding writes rows, and a
 * baseline taken before that first purge would report every row the purge itself
 * removes as the first gate's leak.
 *
 * ⚠ **NO SETTLE DELAY SITS BETWEEN THE GATES.** Running them back to back is the
 * load that makes `gate-dot` and `gate-retirement` fail, and a delay long enough
 * to matter would lengthen an already hour-long run and hide a real fragility
 * rather than record it. riverbed#154 makes that refusal explicit.
 *
 * @param {object} io
 * @param {string[]} io.gates the gate file names, in the order they run
 * @param {() => Promise<Snapshot>} io.snapshot
 * @param {(gate: string) => Promise<{status: string, exit: number|null, ms: number, tail?: string}>} io.runGate
 * @param {() => Promise<{ok: boolean, detail?: string}>} io.purge
 * @param {(result: object, after: Snapshot) => Promise<void>|void} [io.onResult]
 *   called after every gate, so an interrupted run keeps everything measured so
 *   far. It receives the post-purge snapshot beside the result, because the
 *   caller needs the LIVE id set to tell an orphaned row from a kept one and
 *   re-reading it would describe a database one gate further on.
 * @returns {Promise<object[]>} one result per gate, in gate order
 * @throws {InstrumentUnproven} before any gate runs, when the purge cannot run
 */
export const measureResidue = async ({ gates, snapshot, runGate, purge, onResult }) => {
  const probe = await purge()
  if (!probe.ok) throw new InstrumentUnproven(probe.detail ?? '')

  let before = await snapshot()
  const results = []

  for (const gate of gates) {
    const run = await runGate(gate)
    const purged = await purge()
    const after = await snapshot()
    const residue = addedIds(before, after)

    const result = {
      gate,
      ...run,
      residue,
      purgeFailed: purged.ok ? undefined : purged.detail,
    }
    results.push(result)
    if (onResult) await onResult(result, after)

    // THE LINE THE WHOLE ATTRIBUTION RESTS ON. `after` is post-purge, so the
    // next gate starts from a database whose surviving rows are already
    // accounted for and can never be counted again.
    before = after
  }

  return results
}

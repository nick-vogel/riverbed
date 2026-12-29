import type { Where } from 'payload'

/**
 * Read a Payload `where` against one fixture document, for a unit test whose
 * Payload stand-in has to answer a query rather than record it.
 *
 * WHAT THIS CANNOT OBSERVE. It is a MODEL of Payload's query semantics, not
 * Payload's query builder and not Mongo. If the two disagree, the test using this
 * is green and production is wrong, so each test file names the gate that runs
 * its query for real, or says that none does.
 *
 * It models only the operators its callers use and throws on any other. A clause
 * it skipped would read as "matches everything".
 */
export const evaluateWhere = (doc: object, where: Where): boolean => {
  const { and, or, ...fields } = where
  let matches = (and ?? []).map((w) => evaluateWhere(doc, w)).every(Boolean)
  if (or && !or.map((w) => evaluateWhere(doc, w)).some(Boolean)) matches = false

  for (const [field, condition] of Object.entries(fields)) {
    const value = (doc as Record<string, unknown>)[field]
    for (const [op, operand] of Object.entries(condition as Record<string, unknown>)) {
      switch (op) {
        case 'equals':
          if (String(value) !== String(operand)) matches = false
          break
        case 'in':
          if (!(operand as unknown[]).map(String).includes(String(value))) matches = false
          break
        case 'not_equals':
          // Mongo's `$ne` MATCHES a document whose field is absent.
          if (value != null && String(value) === String(operand)) matches = false
          break
        case 'exists':
          // Payload treats an explicit null as "not set".
          if ((value != null) !== (operand === true || operand === 'true')) matches = false
          break
        case 'greater_than':
          if (!(value != null && String(value) > String(operand))) matches = false
          break
        case 'greater_than_equal':
          if (!(value != null && String(value) >= String(operand))) matches = false
          break
        case 'less_than_equal':
          if (!(value != null && String(value) <= String(operand))) matches = false
          break
        case 'contains':
          if (!(value != null && String(value).toLowerCase().includes(String(operand).toLowerCase()))) matches = false
          break
        default:
          throw new Error(`unmodelled query operator: ${op}`)
      }
    }
  }
  return matches
}

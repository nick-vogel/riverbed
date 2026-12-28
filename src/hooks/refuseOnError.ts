import type { BulkOperationResult, CollectionSlug, SelectType } from 'payload'
import { APIError } from 'payload'

/**
 * Turns a partially-failed bulk operation into a thrown error, so the document a
 * `beforeDelete` cascade runs for is NOT deleted on top of a half-done cascade.
 *
 * Payload's bulk delete and bulk update resolve with `{ docs, errors }` instead of
 * rejecting when individual documents fail, so the happy-path `await` alone reports
 * success for exactly the outcome a cascade exists to prevent. Verified against the
 * installed build rather than assumed: a `where`-based `payload.delete` or
 * `payload.update` catches per-document failures and resolves with them in `errors`.
 *
 * The result type is Payload's own `BulkOperationResult`, NOT a hand-written
 * shape with an optional `errors`. That shape typechecked against anything, so a
 * future internal build that renamed or dropped the field would leave this guard
 * as permanent dead code and let a partial cascade through silently, the exact
 * outcome it exists to refuse. Now it is a compile error.
 *
 * **Refusing does not roll back** the rows already changed, because there is no
 * transaction to roll back (see the header of `feedCascade.ts`). Each caller says in
 * `aftermath` what is left. That text is for the server's log: a 500 `APIError` is not
 * public, so the response says only "Something went wrong."
 */
export async function refuseOnError(
  op: Promise<BulkOperationResult<CollectionSlug, SelectType>>,
  { target, failed, aftermath }: { target: string; failed: string; aftermath: string },
): Promise<void> {
  const { errors } = await op
  if (errors.length > 0) {
    throw new APIError(
      `Could not delete ${target}: ${errors.length} ${failed} (${errors[0]?.message ?? 'no reason given'}). ${aftermath}`,
      500,
    )
  }
}

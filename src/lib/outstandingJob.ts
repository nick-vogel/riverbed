import type { Payload } from 'payload'

import type { PayloadJob } from '@/payload-types'

/**
 * The job, if it may still write its result, or `null` when nothing ever will.
 *
 * A stored `pending` that points at a job is only as good as that job. Trusted
 * alone it is a PERMANENT wedge: a refresh would reuse the dead id forever, and
 * the probe would hide a dead cycle's items forever. Three cases mean "never":
 *
 *   * completed: a retry finished it and the row is residue;
 *   * `hasError`: a permanently failed job. Payload's runner skips these, and its
 *     processing lease only makes an ABANDONED job selectable again, never a
 *     failed one;
 *   * gone: `deleteJobOnComplete` defaults to true, so a job that succeeded has
 *     no row, and `findByID` throws.
 */
export const outstandingJob = async (payload: Payload, jobId: string): Promise<PayloadJob | null> => {
  try {
    const job = await payload.findByID({ collection: 'payload-jobs', id: jobId, overrideAccess: true })
    return job.completedAt || job.hasError === true ? null : job
  } catch {
    return null
  }
}

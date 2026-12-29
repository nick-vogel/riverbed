/**
 * The processor time `work` takes, in milliseconds. Not the clock: another program on the
 * machine does not count, so a limit on it holds on a busy laptop as well as in CI.
 */
export const cpuMs = async (work: () => unknown): Promise<number> => {
  const start = process.cpuUsage()
  await work()
  const { user, system } = process.cpuUsage(start)
  return (user + system) / 1_000
}

/** One pass over the inputs in these tests takes far less, and a square one far more. */
export const ONE_PASS_MS = 1_500

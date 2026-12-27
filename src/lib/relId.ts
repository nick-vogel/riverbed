/** The id behind a relationship field, whether or not the read populated it. */
export const relId = <V extends string | { id: string } | null | undefined>(
  value: V,
): string | Extract<V, null | undefined> =>
  (typeof value === 'object' && value ? value.id : value) as string | Extract<V, null | undefined>

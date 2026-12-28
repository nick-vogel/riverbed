/** A `fetch` answer with a JSON body, holding only the parts the callers read. */
export const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

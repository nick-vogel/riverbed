/// <reference types="vite/client" />

declare global {
  // The only BUILD-time variables in this app. Vite inlines anything named
  // `VITE_*` into the client bundle at `pnpm build`, so unlike everything in
  // ProcessEnv below, these must reach the IMAGE BUILD (Dockerfile ARG/ENV fed
  // from repository variables in release.yml) and not merely the running
  // container. Declared explicitly rather than leaning on vite/client's
  // `[key: string]: any` index signature, so a typo is a type error and the
  // optionality — which src/lib/op.ts branches on — is visible.
  interface ImportMetaEnv {
    readonly VITE_OPENPANEL_CLIENT_ID?: string
    readonly VITE_OPENPANEL_API_URL?: string
  }

  namespace NodeJS {
    interface ProcessEnv {
      PAYLOAD_SECRET: string
      // Optional to the TYPE because `src/lib/dbAdapterChoice.ts` is what
      // refuses an unset value, at run time, with a message naming the
      // recovery. `process.env` is filled at run time, so a required
      // declaration would claim a guarantee the compiler cannot enforce.
      MONGODB_URL?: string
      // The documented Payload 3 escape route, reached only by naming one of
      // these deliberately. Neither is set in `.env.example`, in the
      // Dockerfile, or in either CI workflow.
      POSTGRES_URL?: string
      DATABASE_URL?: string
      // `src/utilities/getURL.ts` falls back to `http://localhost:3000` and
      // `src/utilities/canonical.ts` falls back to `DEFAULT_CANONICAL_ORIGIN`,
      // so the app runs with neither of these set.
      NEXT_PUBLIC_SERVER_URL?: string
      // The undocumented alias both of those resolvers fall through to, so this
      // can decide the `rel=canonical` this site emits.
      SERVER_URL?: string
      // Optional here because the app must not assume it: `src/lib/smtpPort.ts`
      // refuses an unset value at run time rather than guessing 1025, which is
      // the main checkout's Mailpit and was reachable from every lane.
      SMTP_PORT?: string
      // Optional by design: unset means the operator copy of a waitlist signup is
      // skipped, and `src/lib/waitlistEmail.ts` branches on exactly that.
      WAITLIST_NOTIFY_TO?: string
    }
  }
}

// If this file has no import/export statements (i.e. is a script)
// convert it into a module by adding an empty export statement.
export {}

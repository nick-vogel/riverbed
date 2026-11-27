# Lane: riverbed-103

Operational values for the worktree at `~/Desktop/JavaScript/riverbed-103`, branch `riverbed-103-audit-findings`. The pipeline state for this lane is in `docs/HANDOFF-riverbed-103.md`.

Every value below is DERIVED from the worktree directory name by `scripts/lib/lane.mjs`. Nothing here is configured, and nothing here is typed by hand. Reprint it at any time with `pnpm lane`.

| Value | This lane |
|---|---|
| lane name | `riverbed-103` |
| app port | 3174 |
| Mailpit web port | 8199 |
| Mailpit SMTP port | 1199 |
| Mailpit container | `riverbed-103-mailpit-1` |
| database | `mongodb://localhost:27019/riverbed-103` |

Mongo is shared with the main checkout on port 27019, and the per-lane database name is what separates them. Mailpit is not shared: this lane starts its own.

## Start this lane's Mailpit

```
pnpm mail:up
```

Run `pnpm mail:down` when the lane is finished with. A Mailpit left running holds two ports another lane may derive.

## Start this lane's server

```
MONGODB_URL=mongodb://localhost:27019/riverbed-103 \
  ALLOW_LOOPBACK_FETCH=1 pnpm dev
```

`pnpm dev` is a launcher, `scripts/dev.mjs`. It resolves this lane's Mailpit SMTP port and sets `SMTP_PORT` in the Vite child, and it sets `APP_URL` to this lane's own origin the same way. Do not set either yourself, and do not pass `--port`: a `--port` that disagrees with the lane is a startup error.

`APP_URL` matters because Better Auth checks a request's `Origin` header against it. Without it, `src/lib/auth.ts` falls back to `http://localhost:3000`, and every passkey route in this lane answers `403 INVALID_ORIGIN`. Start the server any other way and `gate-d-passkey.mjs` fails.

The server binds IPv6 only. Reach it at `http://localhost:3174`. The `127.0.0.1` equivalent refuses the connection.

Detach it from the session with `nohup ... &` then `disown`, or the gates record mass false failures when the session ends.

## Generate types in this lane

```
MONGODB_URL=mongodb://localhost:27019/riverbed-103 pnpm generate:types
```

Naming the database is not optional here. Without it `src/lib/dbAdapterChoice.ts` throws a named error, and nothing is written. That module's header says why a guessed database is unsafe.

## Gate suite

The suite needs all three of `BASE_URL`, `MAILPIT_URL` and `MONGODB_URL`. Run it once with none of them and it prints the exact set for this worktree:

```
pnpm gate:reader
```

A SINGLE gate takes none of the three. It derives all three from the script's own location:

```
node scripts/gate-folders.mjs
```

# Riverbed

Riverbed is an RSS reader that saves what you keep to your own markdown files.

I read a lot, and most of it disappeared. I'd mark an article as read, move on, and a week later
remember the idea but not where I found it. So I built a reader around one action: when something
is worth keeping, you save it and type one line about why. That line is how you find it again.

Riverbed renders each save through a markdown template you control and puts it in an outbox. A
bridge client drains the outbox into your notes. The first one is a companion plugin for Obsidian,
which writes each save into your vault as a markdown file. The files outlive the app, so nothing
you keep depends on Riverbed.

The outbox is a plain HTTP API with a bearer token, so any client can drain it. See
[`docs/outbox-api.md`](docs/outbox-api.md).

The hosted Riverbed is at [riverbedfeed.com](https://riverbedfeed.com). This repository is the
whole application, and you can run your own copy under the license below.

## Stack

- [Payload](https://payloadcms.com) 4.0.0-beta.15 on [TanStack Start](https://tanstack.com/start)
  and Vite. Payload 4 on TanStack Start is experimental upstream, so expect rough edges.
- MongoDB for storage.
- [Better Auth](https://www.better-auth.com) for sign-in. Readers sign in with an email magic link,
  an email one-time code, or a passkey.
- Payload's jobs queue for feed polling, run by an external cron.
- SMTP for mail. In development, [Mailpit](https://mailpit.axllent.org) catches every message.

## Run it locally

You need Node.js 24.22.3 or later on the 24 release line, or Node.js 26.13.1 or later, plus pnpm 9 or 10, and Docker.

1. Install the dependencies:

   ```sh
   pnpm install --ignore-workspace
   ```

2. Start MongoDB (port 27019) and Mailpit (SMTP on 1025, web inbox on 8025):

   ```sh
   docker compose -f docker-compose.dev.yml up -d
   ```

3. Copy the example environment:

   ```sh
   cp .env.example .env
   ```

   Then set `PAYLOAD_SECRET`, `BETTER_AUTH_SECRET` and `CRON_SECRET` to random values. The output
   of `openssl rand -base64 32` works. Everything else in `.env.example` already works for local
   development, and a name left empty is fine. `.env.example` explains each one.

4. Start the dev server:

   ```sh
   pnpm dev
   ```

   It serves on `http://localhost:3000`. The server binds IPv6, so use `localhost`, not
   `127.0.0.1`.

5. Open `http://localhost:3000/login` and sign in with any email address. The sign-in email lands in
   Mailpit at `http://localhost:8025`. The first account you create is the admin. Every account
   after that is a reader.

The reader is at `/reader` and the Payload admin panel is at `/admin`. `/demo` shows the reader with
sample data, no account needed.

`/` answers 404 on a fresh database. The marketing pages (`/`, `/faq`, `/privacy`) live in the
database, so they don't exist until you create them. You can do that in the admin panel, or run
`node scripts/seed-marketing-copy.mjs` against the running server. The script signs in with a
password, as `matrix-admin@riverbed.test` unless you set `ADMIN_EMAIL` and `ADMIN_PASSWORD`. On an
empty database it registers that account itself, which makes it the first user and the admin. Once
any account exists, it registers nothing and stops if it can't sign in. If you want the script, run
it before step 5.

`pnpm dev`, `pnpm test` and the Payload scripts read their environment through
`scripts/with-env.mjs`. In a clone, that's `.env` and then your shell. My own values live in an
encrypted file outside this repository, and the wrapper reads that file first when it's there. You
don't need that file or SOPS. Every run names any variable from `.env.example` that's missing, and
never prints a value.

### Tests and checks

```sh
pnpm test          # the unit tests (Vitest)
pnpm test <file>   # one test file
pnpm typecheck
pnpm lint
```

The `scripts/gate-*.mjs` files are browser and integration checks. They need the dev server, a
database they're allowed to write to, and sometimes Mailpit and Playwright. Read a gate's header
before you run it. Several of them create and delete rows.

## Self-host it

The `Dockerfile` builds a production image. It serves on port 3000 and has a health check at
`/api/health`.

```sh
docker build -t riverbed .
docker run -p 3000:3000 --env-file .env.production riverbed
```

A production instance needs:

- **MongoDB.** Set `MONGODB_URL`. There's no fallback. The app refuses to start without a database.
- **Secrets.** `PAYLOAD_SECRET`, `BETTER_AUTH_SECRET` and `CRON_SECRET`, each 32 bytes or more, and
  each different from your development values.
- **Its public origin.** Set `APP_URL` and `NEXT_PUBLIC_SERVER_URL` to the URL readers open.
  Sign-in links are built from `APP_URL`, and Better Auth rejects requests from any other origin.
- **SMTP.** Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`. Sign-in runs on
  email, so this isn't optional. Port 465 uses implicit TLS.
- **A cron.** Payload's jobs queue polls the feeds. Call `GET /api/payload-jobs/run` every 15
  minutes with the header `Authorization: Bearer <CRON_SECRET>`.
- **Upload storage.** With `S3_BUCKET` empty, favicons and media are written to `public/media` and
  `public/favicons` inside the container, so mount a volume there. For S3-compatible storage, set
  all of the `S3_*` names.
- **Registration.** Set `REGISTRATION_OPEN=false` to close sign-up once your own account exists.

`VITE_OPENPANEL_CLIENT_ID` and `VITE_OPENPANEL_API_URL` turn on analytics, and both are optional.
They're read at build time, not at run time, so pass them to `docker build` as `--build-arg`. Leave
them empty and no analytics are sent.

## License

Riverbed is licensed under the [Functional Source License, Version 1.1, ALv2 Future
License](LICENSE.md) (`FSL-1.1-ALv2`). Copyright 2026 NLVogel, LLC.

FSL is a [Fair Source](https://fair.io) license, not an open source license. Here's what that means
for you:

- **You can** use, copy, modify and redistribute Riverbed for anything other than a Competing Use.
  That includes running it for yourself or inside your organization, non-commercial education and
  research, and professional services you provide to someone who uses Riverbed under this license.
- **You can't** make Riverbed available to others in a commercial product or service that
  substitutes for Riverbed, substitutes for another product or service NLVogel, LLC offers with it,
  or offers the same or substantially similar functionality. That's a Competing Use.
- **After two years, each version becomes Apache 2.0.** Every version of Riverbed converts to the
  Apache License, Version 2.0 on the second anniversary of the date it was made available. From
  then on, that version has no Competing Use limit.

[`LICENSE.md`](LICENSE.md) is the binding text. This summary isn't legal advice.

The Geist and Geist Mono fonts in `public/fonts/` have their own license, the SIL Open Font License
1.1. See [`public/fonts/OFL.txt`](public/fonts/OFL.txt).

## Contributing

I'm not taking outside code contributions yet. Issues and bug reports are welcome.

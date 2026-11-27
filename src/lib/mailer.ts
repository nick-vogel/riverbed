import nodemailer from 'nodemailer'

import { resolveSmtpPort } from './smtpPort'

// Provider-agnostic SMTP transport (spec constraint): production points these
// env vars at Cloudflare Email Service; dev/test at Mailpit; swapping providers
// is an env change, never a code change.
//
// ⚠ BUILT ON FIRST SEND, NOT AT IMPORT, and the difference is when the refusal
// fires. `resolveSmtpPort()` throws on an unset `SMTP_PORT` (see that module for
// why), and a transport built at import would raise that at module evaluation:
// anything that merely reaches this file in the graph, a production build
// included, would fail over a variable it never uses. Lazily, the refusal
// reaches the one operation that actually needs the port.
let transport: nodemailer.Transporter | undefined

const getTransport = (): nodemailer.Transporter => {
  if (!transport) {
    const port = resolveSmtpPort()
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'localhost',
      port,
      // Cloudflare accepts implicit TLS on 465 only, so the port selects it.
      secure: port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    })
  }
  return transport
}

export const sendMail = async (opts: {
  to: string
  subject: string
  text: string
}): Promise<void> => {
  await getTransport().sendMail({
    from: process.env.MAIL_FROM || 'Riverbed <riverbed@localhost>',
    ...opts,
  })
}

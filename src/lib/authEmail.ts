import { sendMail } from './mailer'

// Auth mail dispatch: magic links, OTP codes and account-deletion confirmation
// links go through the provider-agnostic SMTP mailer (Mailpit in dev/CI,
// Cloudflare Email Service in prod). Swapping providers stays an env change.
type AuthMailKind = 'magic-link' | 'otp' | 'account-delete'

export const sendAuthEmail = async (
  email: string,
  kind: AuthMailKind,
  value: string,
): Promise<void> => {
  if (kind === 'magic-link') {
    await sendMail({
      to: email,
      subject: 'Your Riverbed sign-in link',
      text: `Sign in to Riverbed: ${value}\n\nThis link can be used once and expires shortly. If you did not request it, ignore this email.`,
    })
  } else if (kind === 'account-delete') {
    // The callback requires the session cookie, so the link only works in the
    // browser that requested the deletion. Say so plainly in the copy.
    await sendMail({
      to: email,
      subject: 'Confirm deleting your Riverbed account',
      text: `Open this link to permanently delete your Riverbed account: ${value}\n\nOpen it in this browser, the one you used to request the deletion. It will not work anywhere else.\n\nThis deletes your account and everything saved to it, and it cannot be undone. The link can be used once and expires shortly. If you did not request it, ignore this email and nothing will be deleted.`,
    })
  } else {
    await sendMail({
      to: email,
      subject: `Your Riverbed sign-in code: ${value}`,
      text: `Your one-time sign-in code is ${value}\n\nIt expires shortly and works once. If you did not request it, ignore this email.`,
    })
  }
}

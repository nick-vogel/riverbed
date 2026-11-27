import { getServerSideURL } from '../utilities/getURL'
import { sendMail } from './mailer'

type WaitlistSignup = {
  id: string
  email: string
  submittedAt?: string | null
  sourcePage?: string | null
}

// Deliberately a NON-AUTH sibling of authEmail.ts. A waitlist signup is not an
// account, carries no token and grants nothing, so putting it in the auth module
// would widen what a reader has to treat as security-sensitive.

const operatorBody = (signup: WaitlistSignup): string => {
  const adminUrl = `${getServerSideURL()}/admin/collections/waitlist/${signup.id}`
  return [
    `New Riverbed waitlist signup: ${signup.email}`,
    '',
    `Submitted at: ${signup.submittedAt || 'unknown'}`,
    `Source page: ${signup.sourcePage || 'unknown'}`,
    '',
    `Admin row: ${adminUrl}`,
  ].join('\n')
}

// The marketing form promises "We'll be in touch", so the signup gets a plain
// confirmation and nothing else. Issue #89 decided against double opt-in: there
// is no token, no confirm route and no pending state, and the row is confirmed
// the moment it is written.
const confirmationBody = (): string =>
  [
    'Thanks for joining the Riverbed waitlist.',
    '',
    'Riverbed is an RSS reader that saves what you read straight into your markdown vault.',
    'You are on the list, and we will email you when it opens.',
    '',
    'If you did not sign up, ignore this email and nothing else will arrive.',
  ].join('\n')

// Never rejects. The caller is a Payload afterChange hook, and the waitlist route
// treats ANY create throw as a duplicate, so an escaping error here would report a
// genuinely new signup back to the visitor as "already joined".
export const notifyWaitlistSignup = async (signup: WaitlistSignup): Promise<void> => {
  const operatorTo = process.env.WAITLIST_NOTIFY_TO
  if (operatorTo) {
    try {
      await sendMail({
        to: operatorTo,
        subject: `New Riverbed waitlist signup: ${signup.email}`,
        text: operatorBody(signup),
      })
    } catch (err) {
      console.error('[waitlist] operator notification failed', err)
    }
  }

  try {
    await sendMail({
      to: signup.email,
      subject: 'You are on the Riverbed waitlist',
      text: confirmationBody(),
    })
  } catch (err) {
    console.error('[waitlist] confirmation email failed', err)
  }
}

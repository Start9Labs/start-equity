import { createTransport } from 'nodemailer'

export type Mailer = (
  to: string,
  subject: string,
  text: string,
) => Promise<void>

/** Sends through the SMTP server the environment names, or undefined when it names none. */
export function smtpMailer(env: NodeJS.ProcessEnv): Mailer | undefined {
  const host = env['SMTP_HOST']
  if (!host) return undefined
  const from = env['SMTP_FROM']
  const security = env['SMTP_SECURITY'] ?? 'starttls'
  if (!from) throw new Error('SMTP_FROM is required with SMTP_HOST')
  if (security !== 'tls' && security !== 'starttls') {
    throw new Error('SMTP_SECURITY is tls or starttls')
  }
  const user = env['SMTP_USERNAME']
  const transport = createTransport({
    host,
    port: Number(env['SMTP_PORT'] || (security === 'tls' ? 465 : 587)),
    secure: security === 'tls',
    requireTLS: security === 'starttls',
    auth: user ? { user, pass: env['SMTP_PASSWORD'] ?? '' } : undefined,
  })
  return async (to, subject, text) => {
    await transport.sendMail({ from, to, subject, text })
  }
}

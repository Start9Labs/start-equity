import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { auditLog, userSubject, type AuditRecord } from './audit.ts'
import { transact } from './db.ts'

export type User = {
  id: number
  username: string
  /** The identity provider's subject that signs this account in; it then has no password. */
  ssoSub: string | null
} & (
  | {
      role: 'admin' | 'viewer' | 'holder'
      stakeholderId: string
      stakeholderLineage: number
    }
  | { role: 'admin' | 'viewer'; stakeholderId: null; stakeholderLineage: null }
)

const SESSION_DAYS = 7
export const SESSION_MAX_AGE_MS = SESSION_DAYS * 86_400_000
/** Groups grant access for at most this long without another sign-in. */
export const SSO_SESSION_MS = 86_400_000
/** The name of an account the provider gave no verified email. */
export const SSO_USERNAME_PREFIX = 'sso:'
const INVITATION_DAYS = 14
export const RESET_DAYS = 1
export const SIGN_IN_LINK_MINUTES = 15
const N = 16384
const R = 8
const P = 1

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 64, { N, r: R, p: P })
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`
}

/** Unknown and passwordless accounts still incur a password check. */
const DUMMY_PASSWORD_HASH = hashPassword('')

export const verifyPassword = (
  password: string,
  stored: string | null,
): boolean => {
  const [scheme, n, r, p, salt, hash] = stored?.split('$') ?? []
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = scryptSync(
    password,
    Buffer.from(salt, 'base64'),
    expected.length,
    {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    },
  )
  return timingSafeEqual(actual, expected)
}

export const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex')

export class PasswordError extends Error {}

const checkPassword = (password: string) => {
  if (password.length < 12) {
    throw new PasswordError('A password is at least 12 characters')
  }
}

export const endSessions = (db: DatabaseSync, userId: number): void => {
  db.prepare('DELETE FROM session WHERE user_id = ?').run(userId)
}

const endAccess = (db: DatabaseSync, userId: number): void => {
  db.prepare('DELETE FROM invitation WHERE user_id = ?').run(userId)
  endSessions(db, userId)
}

/**
 * Sets a password and role, revoking all sessions and invitations and turning off single
 * sign-on. An email or single-sign-on name must name an active admin or viewer. With `first`,
 * refused once there is an active admin; until then it also restores an account that lost the role.
 */
export function setUser(
  db: DatabaseSync,
  username: string,
  password: string,
  role: 'admin' | 'viewer',
  first = false,
): void {
  const email = emailAddress(username)
  const existing =
    email ?? (username.startsWith(SSO_USERNAME_PREFIX) ? username : undefined)
  if (!existing && !/^[a-z0-9._-]{1,64}$/.test(username)) {
    throw new Error(
      'Expected an email or a username of 1–64 letters a–z, digits, dots, underscores or hyphens',
    )
  }
  checkPassword(password)
  const hash = hashPassword(password)
  transact(db, () => {
    if (first && activeAdmins(db).length) {
      throw new Error('There is already an active admin')
    }
    const user = db
      .prepare(
        existing
          ? `UPDATE user SET password_hash = ?, role = ?, sso_issuer = NULL, sso_sub = NULL,
               passwordless = 0
             WHERE username = ? AND ${ACTIVE} AND role IN ('admin', 'viewer')
             RETURNING id`
          : `INSERT INTO user (password_hash, role, username) VALUES (?, ?, ?)
             ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role,
               sso_issuer = NULL, sso_sub = NULL
             RETURNING id`,
      )
      .get(hash, role, existing ?? username) as { id: number } | undefined
    if (!user) throw new Error('No active admin or viewer uses that sign-in')
    endAccess(db, user.id)
  })
}

/**
 * Sets the password of an account that is still an active admin, whatever its sign-in name is
 * now, and returns that name. Revokes what `setUser` does.
 */
export function resetAdmin(
  db: DatabaseSync,
  id: number,
  password: string,
): string {
  checkPassword(password)
  const hash = hashPassword(password)
  return transact(db, () => {
    const user = db
      .prepare(
        `UPDATE user SET password_hash = ?, sso_issuer = NULL, sso_sub = NULL, passwordless = 0
         WHERE id = ? AND role = 'admin' AND ${ACTIVE}
         RETURNING username`,
      )
      .get(hash, id) as { username: string } | undefined
    if (!user) throw new Error('That account is no longer an active admin')
    endAccess(db, id)
    return user.username
  })
}

/** SQL predicate for an account StartEquity itself signs in. */
export const LOCAL_ACTIVE =
  '(user.password_hash IS NOT NULL OR user.passwordless = 1)'
/** SQL predicate for an account past its invitation. */
const ACTIVE = `(${LOCAL_ACTIVE} OR user.sso_sub IS NOT NULL)`
/** SQL predicate for an account still waiting on its invitation. */
export const INVITED = `NOT ${ACTIVE}`

/** The active admins, each of which `resetAdmin` can reset. */
export const activeAdmins = (db: DatabaseSync) =>
  db
    .prepare(
      `SELECT id, username FROM user WHERE role = 'admin' AND ${ACTIVE} ORDER BY id`,
    )
    .all()
    .map(({ id, username }) => ({
      id: Number(id),
      username: String(username),
    }))

export const USER_COLUMNS = `user.id, user.username, user.role, user.stakeholder_id AS stakeholderId,
  user.stakeholder_lineage AS stakeholderLineage, user.sso_sub AS ssoSub`

/** Single-sign-on sessions expire sooner, even without a provider session ID. */
export const startSession = (
  db: DatabaseSync,
  userId: number,
  sso?: { sid: string | null },
): string => {
  const token = randomBytes(32).toString('base64url')
  const now = new Date()
  db.prepare('DELETE FROM session WHERE expires_at < ?').run(now.toISOString())
  db.prepare(
    'INSERT INTO session (token_hash, user_id, expires_at, sso_sid) VALUES (?, ?, ?, ?)',
  ).run(
    tokenHash(token),
    userId,
    new Date(
      now.getTime() + (sso ? SSO_SESSION_MS : SESSION_MAX_AGE_MS),
    ).toISOString(),
    sso?.sid ?? null,
  )
  return token
}

/** The stored form of a typed username. */
export const signInName = (username: string): string => {
  const name = username.trim()
  return name.startsWith(SSO_USERNAME_PREFIX) ? name : name.toLowerCase()
}

/** A new session token for the user the credentials name, or undefined. An invited user's username is their email. */
export function signIn(
  db: DatabaseSync,
  username: string,
  password: string,
): { token: string; user: User } | undefined {
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS}, password_hash FROM user WHERE username = ?`,
    )
    .get(signInName(username)) as
    (User & { password_hash: string | null }) | undefined
  const verified = verifyPassword(
    password,
    row?.password_hash ?? DUMMY_PASSWORD_HASH,
  )
  if (!row?.password_hash || !verified) return undefined
  const { password_hash: _, ...user } = row
  return { token: startSession(db, user.id), user }
}

/** SQL predicate for a session live at the bound time. */
export const UNEXPIRED_SESSION = 'session.expires_at > ?'

/** The owner of an unexpired session by its stored token hash. */
export const userForSessionHash = (
  db: DatabaseSync,
  hash: string,
): User | undefined =>
  db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM session JOIN user ON user.id = session.user_id
       WHERE session.token_hash = ? AND ${UNEXPIRED_SESSION}`,
    )
    .get(hash, new Date().toISOString()) as User | undefined

export const userForToken = (db: DatabaseSync, token: string) =>
  userForSessionHash(db, tokenHash(token))

/** A normalized email address, or undefined when `value` is not one. */
export const emailAddress = (value: unknown): string | undefined => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? email
    : undefined
}

/** Replaces a password link; only the return value holds the token. */
export function invite(
  db: DatabaseSync,
  userId: number,
  invitedBy: number | null,
  days = INVITATION_DAYS,
): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString()
  db.prepare(
    `INSERT INTO invitation (token_hash, user_id, expires_at, invited_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash,
       expires_at = excluded.expires_at, invited_by = excluded.invited_by,
       created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(tokenHash(token), userId, expiresAt, invitedBy)
  return { token, expiresAt }
}

/** The account and password requirements of an unexpired invitation or reset. */
export function invitedUser(
  db: DatabaseSync,
  token: string,
  emailLinks: boolean,
) {
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS}, ${LOCAL_ACTIVE} AS reset
       FROM invitation JOIN user ON user.id = invitation.user_id
       WHERE invitation.token_hash = ? AND invitation.expires_at > ?`,
    )
    .get(tokenHash(token), new Date().toISOString()) as
    (User & { reset: number }) | undefined
  if (!row) return undefined
  const reset = !!row.reset
  return {
    ...row,
    reset,
    passwordOptional:
      emailLinks && !reset && emailAddress(row.username) === row.username,
  }
}

/** An active account StartEquity itself signs in, with or without a password. */
export const localUser = (db: DatabaseSync, idOrName: number | string) => {
  const row = db
    .prepare(
      `SELECT id, username, passwordless FROM user
       WHERE ${typeof idOrName === 'number' ? 'id' : 'username'} = ?
         AND ${LOCAL_ACTIVE}`,
    )
    .get(idOrName) as
    (Pick<User, 'id' | 'username'> & { passwordless: number }) | undefined
  return row && { ...row, passwordless: !!row.passwordless }
}

/** A single-use sign-in link; only the return value holds the token. */
export function createSignInLink(
  db: DatabaseSync,
  userId: number,
  next: string,
): string {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  db.prepare('DELETE FROM sign_in_link WHERE expires_at <= ?').run(
    new Date(now).toISOString(),
  )
  db.prepare(
    'INSERT INTO sign_in_link (token_hash, user_id, next, expires_at) VALUES (?, ?, ?, ?)',
  ).run(
    tokenHash(token),
    userId,
    next,
    new Date(now + SIGN_IN_LINK_MINUTES * 60_000).toISOString(),
  )
  return token
}

/** The account an unexpired sign-in link is for. */
export const signInLinkUser = (db: DatabaseSync, token: string) =>
  db
    .prepare(
      `SELECT user.id, user.username, sign_in_link.next
       FROM sign_in_link JOIN user ON user.id = sign_in_link.user_id
       WHERE sign_in_link.token_hash = ? AND sign_in_link.expires_at > ?`,
    )
    .get(tokenHash(token), new Date().toISOString()) as
    (Pick<User, 'id' | 'username'> & { next: string }) | undefined

/** Spends every sign-in link of the linked account and signs it in. */
export const takeSignInLink = (
  db: DatabaseSync,
  token: string,
): { token: string; next: string } | undefined =>
  transact(db, () => {
    const user = signInLinkUser(db, token)
    if (!user) return undefined
    db.prepare('DELETE FROM sign_in_link WHERE user_id = ?').run(user.id)
    return { token: startSession(db, user.id), next: user.next }
  })

export const hasPendingInvitation = (db: DatabaseSync, userId: number) =>
  !!db
    .prepare('SELECT 1 FROM invitation WHERE user_id = ? AND expires_at > ?')
    .get(userId, new Date().toISOString())

export const discardInvitation = (db: DatabaseSync, token: string): void => {
  db.prepare('DELETE FROM invitation WHERE token_hash = ?').run(
    tokenHash(token),
  )
}

/**
 * Ends old sessions and signs in the linked user. Accepting without a password
 * requires an invitation to an email sign-in and enabled email links.
 */
export function acceptInvitation(
  db: DatabaseSync,
  token: string,
  password: string | null,
  emailLinks: boolean,
): { token: string; user: User } | undefined {
  if (password !== null) checkPassword(password)
  return auditLog(db).write(record => {
    const linked = invitedUser(db, token, emailLinks)
    if (!linked) return undefined
    const { reset, passwordOptional, ...user } = linked
    if (password === null && !passwordOptional) {
      throw new PasswordError('This link requires a password')
    }
    discardInvitation(db, token)
    db.prepare(
      'UPDATE user SET password_hash = ?, passwordless = ? WHERE id = ?',
    ).run(
      password === null ? null : hashPassword(password),
      Number(password === null),
      user.id,
    )
    endSessions(db, user.id)
    const session = startSession(db, user.id)
    record(user, {
      action: reset ? 'user.password_reset' : 'user.activated',
      subject: userSubject(user.id),
      label: user.username,
    })
    return { token: session, user }
  })
}

export const signOut = (db: DatabaseSync, token: string): void => {
  db.prepare('DELETE FROM session WHERE token_hash = ?').run(tokenHash(token))
}

const EMAIL_CHANGE_DAYS = 2

/** Optional emails; each is on unless its user turned it off. */
export const EMAIL_PREFERENCES = ['exerciseRequests'] as const
export type EmailPreference = (typeof EMAIL_PREFERENCES)[number]
export type EmailPreferences = Record<EmailPreference, boolean>

export function emailPreferences(
  db: DatabaseSync,
  userId: number,
): EmailPreferences {
  const row = db
    .prepare('SELECT email_preferences FROM user WHERE id = ?')
    .get(userId) as { email_preferences: string } | undefined
  const stored = JSON.parse(row?.email_preferences ?? '{}') as Record<
    string,
    unknown
  >
  return Object.fromEntries(
    EMAIL_PREFERENCES.map(key => [key, stored[key] !== false]),
  ) as EmailPreferences
}

export function setEmailPreferences(
  db: DatabaseSync,
  userId: number,
  preferences: EmailPreferences,
): void {
  db.prepare('UPDATE user SET email_preferences = ? WHERE id = ?').run(
    JSON.stringify(preferences),
    userId,
  )
}

/** Whether the password is the user's own. */
export function hasPassword(
  db: DatabaseSync,
  userId: number,
  password: string,
): boolean {
  const row = db
    .prepare('SELECT password_hash FROM user WHERE id = ?')
    .get(userId) as { password_hash: string | null } | undefined
  return verifyPassword(password, row?.password_hash ?? null)
}

/** Sets a new password, revokes pending email links and ends every other session. */
export function changePassword(
  db: DatabaseSync,
  userId: number,
  password: string,
  keepToken: string,
): void {
  checkPassword(password)
  db.prepare('UPDATE user SET password_hash = ? WHERE id = ?').run(
    hashPassword(password),
    userId,
  )
  signOutOthers(db, userId, keepToken)
}

/** Ends every other session; returns how many were still active. */
export const signOutOthers = (
  db: DatabaseSync,
  userId: number,
  keepToken: string,
): number => {
  const now = new Date().toISOString()
  return db
    .prepare(
      `DELETE FROM session WHERE user_id = ? AND token_hash != ? RETURNING ${UNEXPIRED_SESSION} AS active`,
    )
    .all(userId, tokenHash(keepToken), now)
    .filter(row => row['active'] === 1).length
}

export const emailTaken = (db: DatabaseSync, email: string, userId: number) =>
  !!db
    .prepare('SELECT 1 FROM user WHERE username = ? AND id != ?')
    .get(email, userId)

/** Replaces the user's pending email change; the token is the only copy. */
export function requestEmailChange(
  db: DatabaseSync,
  userId: number,
  email: string,
): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(
    Date.now() + EMAIL_CHANGE_DAYS * 86_400_000,
  ).toISOString()
  db.prepare(
    `INSERT INTO email_change (token_hash, user_id, email, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash,
       email = excluded.email, expires_at = excluded.expires_at`,
  ).run(tokenHash(token), userId, email, expiresAt)
  return { token, expiresAt }
}

export const pendingEmail = (db: DatabaseSync, userId: number) =>
  (
    db
      .prepare(
        'SELECT email FROM email_change WHERE user_id = ? AND expires_at > ?',
      )
      .get(userId, new Date().toISOString()) as { email: string } | undefined
  )?.email ?? null

/** Spends the unexpired email change named by the link. */
export const takeEmailChange = (db: DatabaseSync, token: string) =>
  db
    .prepare(
      `DELETE FROM email_change WHERE token_hash = ? AND expires_at > ?
       RETURNING user_id AS userId, email`,
    )
    .get(tokenHash(token), new Date().toISOString()) as
    { userId: number; email: string } | undefined

/** Changes the sign-in email and audits it within the caller's transaction. */
export function setEmail(
  db: DatabaseSync,
  user: Pick<User, 'id' | 'username'>,
  email: string,
  record: AuditRecord,
): void {
  db.prepare('UPDATE user SET username = ? WHERE id = ?').run(email, user.id)
  record(user, {
    action: 'user.email_changed',
    subject: userSubject(user.id),
    label: email,
    note: `From ${user.username}`,
  })
}

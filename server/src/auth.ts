import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { auditLog, userSubject } from './audit.ts'

export type User = { id: number; username: string } & (
  | { role: 'admin' | 'viewer'; stakeholderId: null; holderPackageSeq: null }
  | { role: 'holder'; stakeholderId: string; holderPackageSeq: number }
)

const SESSION_DAYS = 7
const INVITATION_DAYS = 14
const N = 16384
const R = 8
const P = 1

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 64, { N, r: R, p: P })
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`
}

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

const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex')

export class PasswordError extends Error {}

const checkPassword = (password: string) => {
  if (password.length < 12) {
    throw new PasswordError('A password is at least 12 characters')
  }
}

/** Creates or replaces a user's password and role, and signs that user out everywhere. */
export function setUser(
  db: DatabaseSync,
  username: string,
  password: string,
  role: 'admin' | 'viewer',
): void {
  if (!/^[a-z0-9._-]{1,64}$/.test(username)) {
    throw new Error('A username is 1–64 of a-z, 0-9, ".", "_" and "-"')
  }
  checkPassword(password)
  db.prepare(
    `INSERT INTO user (username, password_hash, role) VALUES (?, ?, ?)
     ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role`,
  ).run(username, hashPassword(password), role)
  db.prepare(
    'DELETE FROM session WHERE user_id = (SELECT id FROM user WHERE username = ?)',
  ).run(username)
}

const USER = `user.id, user.username, user.role, user.stakeholder_id AS stakeholderId,
  user.holder_package_seq AS holderPackageSeq`

const startSession = (db: DatabaseSync, userId: number): string => {
  const token = randomBytes(32).toString('base64url')
  const now = new Date()
  db.prepare('DELETE FROM session WHERE expires_at < ?').run(now.toISOString())
  db.prepare(
    'INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
  ).run(
    tokenHash(token),
    userId,
    new Date(now.getTime() + SESSION_DAYS * 86_400_000).toISOString(),
  )
  return token
}

/** A new session token for the user the credentials name, or undefined. An invited user's username is their email. */
export function signIn(
  db: DatabaseSync,
  username: string,
  password: string,
): { token: string; user: User } | undefined {
  const row = db
    .prepare(`SELECT ${USER}, password_hash FROM user WHERE username = ?`)
    .get(username.trim().toLowerCase()) as
    (User & { password_hash: string | null }) | undefined
  if (!row || !verifyPassword(password, row.password_hash)) return undefined
  const { password_hash: _, ...user } = row
  return { token: startSession(db, user.id), user }
}

export const userForToken = (
  db: DatabaseSync,
  token: string,
): User | undefined =>
  db
    .prepare(
      `SELECT ${USER} FROM session JOIN user ON user.id = session.user_id
       WHERE session.token_hash = ? AND session.expires_at > ?`,
    )
    .get(tokenHash(token), new Date().toISOString()) as User | undefined

/** A normalized email address, or undefined when `value` is not one. */
export const emailAddress = (value: unknown): string | undefined => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? email
    : undefined
}

/** Replaces a user's invitation; the token is the only copy. */
export function invite(
  db: DatabaseSync,
  userId: number,
  invitedBy: number,
): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(
    Date.now() + INVITATION_DAYS * 86_400_000,
  ).toISOString()
  db.prepare(
    `INSERT INTO invitation (token_hash, user_id, expires_at, invited_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash,
       expires_at = excluded.expires_at, invited_by = excluded.invited_by,
       created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(tokenHash(token), userId, expiresAt, invitedBy)
  return { token, expiresAt }
}

/** The user an unexpired invitation is for. */
export const invitedUser = (
  db: DatabaseSync,
  token: string,
): User | undefined =>
  db
    .prepare(
      `SELECT ${USER} FROM invitation JOIN user ON user.id = invitation.user_id
       WHERE invitation.token_hash = ? AND invitation.expires_at > ?`,
    )
    .get(tokenHash(token), new Date().toISOString()) as User | undefined

/** Sets the invited user's password, spends the invitation and signs them in. */
export function acceptInvitation(
  db: DatabaseSync,
  token: string,
  password: string,
): { token: string; user: User } | undefined {
  checkPassword(password)
  return auditLog(db).write(record => {
    const user = invitedUser(db, token)
    if (!user) return undefined
    db.prepare('UPDATE user SET password_hash = ? WHERE id = ?').run(
      hashPassword(password),
      user.id,
    )
    db.prepare('DELETE FROM invitation WHERE user_id = ?').run(user.id)
    db.prepare('DELETE FROM session WHERE user_id = ?').run(user.id)
    const session = startSession(db, user.id)
    record(user, {
      action: 'user.activated',
      subject: userSubject(user.id),
      label: user.username,
    })
    return { token: session, user }
  })
}

export const signOut = (db: DatabaseSync, token: string): void => {
  db.prepare('DELETE FROM session WHERE token_hash = ?').run(tokenHash(token))
}

export const SESSION_MAX_AGE_MS = SESSION_DAYS * 86_400_000

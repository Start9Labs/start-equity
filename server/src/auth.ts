import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export type Role = 'admin' | 'viewer'

export interface User {
  id: number
  username: string
  role: Role
}

const SESSION_DAYS = 7
const N = 16384
const R = 8
const P = 1

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, 64, { N, r: R, p: P })
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`
}

export const verifyPassword = (password: string, stored: string): boolean => {
  const [scheme, n, r, p, salt, hash] = stored.split('$')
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

/** Creates or replaces a user's password and role, and signs that user out everywhere. */
export function setUser(
  db: DatabaseSync,
  username: string,
  password: string,
  role: Role,
): void {
  if (!/^[a-z0-9._-]{1,64}$/.test(username)) {
    throw new Error('A username is 1–64 of a-z, 0-9, ".", "_" and "-"')
  }
  if (password.length < 12) {
    throw new Error('A password is at least 12 characters')
  }
  db.prepare(
    `INSERT INTO user (username, password_hash, role) VALUES (?, ?, ?)
     ON CONFLICT (username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role`,
  ).run(username, hashPassword(password), role)
  db.prepare(
    'DELETE FROM session WHERE user_id = (SELECT id FROM user WHERE username = ?)',
  ).run(username)
}

/** A new session token for the user the credentials name, or undefined. */
export function signIn(
  db: DatabaseSync,
  username: string,
  password: string,
): { token: string; user: User } | undefined {
  const row = db
    .prepare(
      'SELECT id, username, role, password_hash FROM user WHERE username = ?',
    )
    .get(username) as (User & { password_hash: string }) | undefined
  if (!row || !verifyPassword(password, row.password_hash)) return undefined
  const token = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString()
  db.prepare('DELETE FROM session WHERE expires_at < ?').run(
    new Date().toISOString(),
  )
  db.prepare(
    'INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
  ).run(tokenHash(token), row.id, expires)
  return { token, user: { id: row.id, username: row.username, role: row.role } }
}

export const userForToken = (
  db: DatabaseSync,
  token: string,
): User | undefined =>
  db
    .prepare(
      `SELECT user.id, user.username, user.role FROM session JOIN user ON user.id = session.user_id
       WHERE session.token_hash = ? AND session.expires_at > ?`,
    )
    .get(tokenHash(token), new Date().toISOString()) as User | undefined

export const signOut = (db: DatabaseSync, token: string): void => {
  db.prepare('DELETE FROM session WHERE token_hash = ?').run(tokenHash(token))
}

export const SESSION_MAX_AGE_MS = SESSION_DAYS * 86_400_000

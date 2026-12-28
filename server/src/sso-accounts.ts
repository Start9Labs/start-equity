import type { DatabaseSync } from 'node:sqlite'
import { auditLog, userSubject, type AuditRecord } from './audit.ts'
import {
  emailTaken,
  endSessions,
  setEmail,
  SSO_USERNAME_PREFIX,
  startSession,
  USER_COLUMNS,
  type User,
} from './auth.ts'
import { transact } from './db.ts'
import {
  roleForGroups,
  type SsoLogout,
  type SsoSettings,
  type SsoSignIn,
} from './sso.ts'

export const SSO_PENDING_MS = 10 * 60_000

export type SsoRefusal =
  | 'no-access'
  | 'conflict'
  | 'unverified'
  | 'other-account'
  | 'lower-role'
  | 'expired'
  | 'signed-out'

export type PendingSignIn = { logoutCursor: number; expiresAt: string }

const logoutTargets = (sub: string, sid: string) =>
  `(sso_logout.sub IS NULL OR sso_logout.sub = ${sub}) AND
   (sso_logout.sid IS NULL OR sso_logout.sid = ${sid})`

/**
 * Accounts the identity provider signs in. Each sign-in writes what the provider says to the
 * account (its role, from groups, and its verified email); requests read only the account.
 */
export function ssoAccounts(
  db: DatabaseSync,
  settings: SsoSettings | undefined,
  ownStakeholder: (user: User) => string | null,
) {
  const issuer = settings && new URL(settings.issuer).href
  const audit = auditLog(db)

  // Sessions and pending sign-ins belong to the configured provider and client.
  transact(db, () => {
    const prior = db
      .prepare('SELECT issuer, client_id AS clientId FROM sso_client')
      .get() as { issuer: string; clientId: string } | undefined
    if (prior?.issuer === issuer && prior?.clientId === settings?.clientId) {
      return
    }
    db.exec(`
      DELETE FROM session WHERE sso_sid IS NOT NULL
        OR user_id IN (SELECT id FROM user WHERE sso_sub IS NOT NULL);
      DELETE FROM sso_pending;
      DELETE FROM sso_logout;
      DELETE FROM sso_client;
    `)
    if (settings) {
      db.prepare(
        'INSERT INTO sso_client (singleton, issuer, client_id) VALUES (1, ?, ?)',
      ).run(issuer!, settings.clientId)
    }
  })

  const account = (where: string, ...values: string[]) =>
    db
      .prepare(
        `SELECT ${USER_COLUMNS}, user.sso_issuer AS ssoIssuer FROM user WHERE ${where}`,
      )
      .get(...values) as (User & { ssoIssuer: string | null }) | undefined

  /** A refused first sign-in preserves existing credentials and sessions. */
  const admit = (
    settings: SsoSettings,
    issuer: string,
    identity: SsoSignIn,
    record: AuditRecord,
    connecting?: number,
  ): { user: User; role: User['role'] } | SsoRefusal => {
    const { sub, email } = identity
    const verifiedEmail = email?.verified ? email.address : undefined
    const linked = account('sso_issuer = ? AND sso_sub = ?', issuer, sub)
    if (linked && connecting !== undefined && linked.id !== connecting)
      return 'other-account'
    const unlinked = linked
      ? undefined
      : connecting !== undefined
        ? account('id = ?', String(connecting))
        : email
          ? account('username = ?', email.address)
          : undefined
    if (unlinked && connecting === undefined && !verifiedEmail)
      return 'unverified'
    if (unlinked?.ssoIssuer === issuer) return 'conflict'
    const existing = linked ?? unlinked
    const role =
      roleForGroups(identity.groups, settings) ??
      (existing &&
      (linked || existing.role === 'holder') &&
      ownStakeholder(existing) !== null
        ? 'holder'
        : null)
    if (!role) {
      if (linked) endSessions(db, linked.id)
      return 'no-access'
    }
    // Connecting is a choice, so it never costs an admin the role.
    if (
      connecting !== undefined &&
      existing?.role === 'admin' &&
      role !== 'admin'
    )
      return 'lower-role'
    if (linked) return { user: linked, role }
    if (existing) {
      db.prepare(
        `UPDATE user SET sso_issuer = ?, sso_sub = ?, password_hash = NULL, passwordless = 0 WHERE id = ?`,
      ).run(issuer, sub, existing.id)
      db.prepare('DELETE FROM invitation WHERE user_id = ?').run(existing.id)
      db.prepare('DELETE FROM email_change WHERE user_id = ?').run(existing.id)
      endSessions(db, existing.id)
      record(existing, {
        action: 'user.sso_linked',
        subject: userSubject(existing.id),
        label: existing.username,
      })
      return { user: existing, role }
    }
    const username =
      verifiedEmail ??
      `${SSO_USERNAME_PREFIX}${encodeURIComponent(identity.username ?? sub)}`
    if (!verifiedEmail && account('username = ?', username)) return 'conflict'
    const id = Number(
      db
        .prepare(
          'INSERT INTO user (username, role, sso_issuer, sso_sub) VALUES (?, ?, ?, ?)',
        )
        .run(username, role, issuer, sub).lastInsertRowid,
    )
    record(
      { id, username },
      {
        action: 'user.sso_created',
        subject: userSubject(id),
        label: username,
        note: `${role}, from ${settings.name}`,
      },
    )
    return { user: account('id = ?', String(id))!, role }
  }

  /**
   * Signs someone in, writing the role their groups grant and their verified email to the account.
   * `connecting` is the signed-in account to link, whatever its email.
   */
  const signIn = (
    identity: SsoSignIn,
    pending: PendingSignIn,
    connecting?: number,
  ): { token: string; user: User } | SsoRefusal => {
    if (!settings || !issuer) return 'no-access'
    const now = new Date().toISOString()
    if (pending.expiresAt <= now) return 'expired'
    return audit.write(record => {
      db.prepare('DELETE FROM sso_logout WHERE expires_at <= ?').run(now)
      const ended = db
        .prepare(
          `SELECT 1 FROM sso_logout WHERE ${logoutTargets('?', '?')}
           AND (sid IS NOT NULL OR id > ?)`,
        )
        .get(identity.sub, identity.sid, pending.logoutCursor)
      if (ended) return 'signed-out'
      const admitted = admit(settings, issuer, identity, record, connecting)
      if (typeof admitted === 'string') return admitted
      const { user, role } = admitted
      if (role !== user.role) {
        db.prepare('UPDATE user SET role = ? WHERE id = ?').run(role, user.id)
        record(user, {
          action: 'user.role_changed',
          subject: userSubject(user.id),
          label: user.username,
          note: `Groups at ${settings.name}`,
          changes: [
            { key: 'role', label: 'Role', before: user.role, after: role },
          ],
        })
      }
      const email = identity.email
      if (
        email?.verified &&
        email.address !== user.username &&
        !emailTaken(db, email.address, user.id)
      ) {
        setEmail(db, user, email.address, record)
      }
      return {
        token: startSession(db, user.id, { sid: identity.sid }),
        user: { ...account('id = ?', String(user.id))! },
      }
    })
  }

  /** Ends the sessions a verified back-channel logout names, and refuses sign-ins it overtakes. */
  const loggedOut = ({ jti, sub, sid }: SsoLogout) => {
    if (!issuer) return
    transact(db, () => {
      const now = new Date()
      db.prepare('DELETE FROM sso_logout WHERE expires_at <= ?').run(
        now.toISOString(),
      )
      const { changes } = db
        .prepare(
          `INSERT INTO sso_logout (jti, sub, sid, expires_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (jti) DO NOTHING`,
        )
        .run(
          jti,
          sub,
          sid,
          new Date(now.getTime() + SSO_PENDING_MS).toISOString(),
        )
      if (!changes) return
      db.prepare(
        `DELETE FROM session WHERE EXISTS (
           SELECT 1 FROM user JOIN sso_logout ON sso_logout.jti = ?
           WHERE user.sso_issuer = ? AND user.id = session.user_id
             AND ${logoutTargets('user.sso_sub', 'session.sso_sid')}
         )`,
      ).run(jti, issuer)
    })
  }

  /** Turns off single sign-on for an account, keeping its role and stakeholder link. */
  const unlink = (id: number) => {
    const { changes } = db
      .prepare(
        'UPDATE user SET sso_issuer = NULL, sso_sub = NULL WHERE id = ? AND sso_sub IS NOT NULL',
      )
      .run(id)
    if (changes) endSessions(db, id)
    return changes > 0
  }

  return { signIn, loggedOut, unlink }
}

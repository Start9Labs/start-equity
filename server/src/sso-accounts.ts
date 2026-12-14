import type { DatabaseSync } from 'node:sqlite'
import { auditLog, userSubject, type AuditRecord } from './audit.ts'
import {
  emailAddress,
  emailTaken,
  endSessions,
  invite,
  linkSso,
  setEmail,
  setLocalCredentials,
  SSO_USERNAME_PREFIX,
  startSession,
  tokenHash,
  USER_COLUMNS,
  type User,
} from './auth.ts'
import { transact } from './db.ts'
import { directoryStore, roleForGroups } from './directory.ts'
import type { SsoLogout, SsoSettings, SsoSignIn } from './sso.ts'

export const SSO_PENDING_MS = 10 * 60_000

type Refusal = 'no-access' | 'conflict' | 'expired' | 'signed-out'

export type PendingAdmission = { logoutCursor: number; expiresAt: string }

const logoutTargets = (sub: string, sid: string) =>
  `(sso_logout.sub IS NULL OR sso_logout.sub = ${sub}) AND
   (sso_logout.sid IS NULL OR sso_logout.sid = ${sid})`

/** Staff groups override a holder grant without replacing it. */
const withStaffRole = (
  user: User,
  staffRole: 'admin' | 'viewer' | null,
): User | undefined =>
  staffRole
    ? { ...user, role: staffRole, stakeholderId: null, holderPackageSeq: null }
    : user.role === 'holder'
      ? user
      : undefined

/** A replacement client starts with no directory grants, sessions or pending sign-ins. */
function bindClient(db: DatabaseSync, settings: SsoSettings | undefined) {
  transact(db, () => {
    const endClientSessions = () =>
      db.exec(`
      DELETE FROM session WHERE user_id IN (SELECT id FROM user WHERE sso_sub IS NOT NULL);
      DELETE FROM sso_pending;
      UPDATE user SET sso_claim_role = NULL WHERE sso_claim_role IS NOT NULL;
    `)
    if (!settings) {
      endClientSessions()
      return
    }
    const { issuer, clientId, scimToken } = settings
    const hash = scimToken ? tokenHash(scimToken) : null
    const enabled = Number(hash !== null)
    const prior = db.prepare('SELECT * FROM sso_client').get() as
      | {
          issuer: string
          client_id: string
          scim_enabled: number
          scim_token_hash: string | null
        }
      | undefined
    const clientChanged =
      prior && (prior.issuer !== issuer || prior.client_id !== clientId)
    if (prior && (clientChanged || prior.scim_enabled !== enabled)) {
      if (hash && prior.scim_token_hash === hash) {
        throw new Error(
          'Set a fresh OIDC_SCIM_TOKEN for the new provisioning configuration',
        )
      }
      endClientSessions()
      db.exec('DELETE FROM directory_group; DELETE FROM directory_user')
      if (clientChanged) db.exec('DELETE FROM sso_logout')
    }
    db.prepare(
      `INSERT INTO sso_client (singleton, issuer, client_id, scim_enabled, scim_token_hash) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (singleton) DO UPDATE SET issuer = excluded.issuer, client_id = excluded.client_id,
         scim_enabled = excluded.scim_enabled, scim_token_hash = excluded.scim_token_hash`,
    ).run(issuer, clientId, enabled, hash ?? prior?.scim_token_hash ?? null)
  })
}

export function ssoAccounts(db: DatabaseSync, settings?: SsoSettings) {
  const config = settings && {
    ...settings,
    issuer: new URL(settings.issuer).href,
  }
  const directory = directoryStore(db)
  const audit = auditLog(db)
  bindClient(db, config)

  const provisioned = (sub: string) =>
    config?.scimToken ? directory.person(sub, config) : undefined

  const access = (user: User): { user: User; email?: string } | undefined => {
    if (user.ssoSub === null)
      return { user, email: emailAddress(user.username) }
    if (!config || user.ssoIssuer !== config.issuer) return undefined
    const person = provisioned(user.ssoSub)
    if (person && !person.active) return undefined
    const effective = withStaffRole(
      user,
      person ? person.role : user.ssoClaimRole,
    )
    if (!effective) return undefined
    const email = emailAddress(user.username)
    return {
      user: effective,
      email: !person || person.email === email ? email : undefined,
    }
  }

  /** Issues a local invitation only to a currently authorized account. */
  const unlinkForInvitation = (actor: User, id: number) =>
    audit.write(record => {
      const target = db
        .prepare(`SELECT ${USER_COLUMNS} FROM user WHERE id = ?`)
        .get(id) as User | undefined
      if (target?.ssoSub == null) return undefined
      const grant = access(target)
      if (!grant) return 'The provider grants this account no access to keep'
      if (emailAddress(target.username) && !grant.email)
        return 'The sign-in email does not match the current directory email'
      const role = target.role === 'holder' ? 'holder' : grant.user.role
      setLocalCredentials(db, id, role, null)
      const invitation = invite(db, id, actor.id)
      record(actor, {
        action: 'user.sso_unlinked',
        subject: userSubject(id),
        label: target.username,
      })
      return { email: grant.email, invitation }
    })

  const retireIneligible = () => {
    const sessionUsers = db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM user WHERE sso_sub IS NOT NULL AND EXISTS (
           SELECT 1 FROM session WHERE user_id = user.id AND expires_at > ?
         )`,
      )
      .all(new Date().toISOString()) as unknown as User[]
    for (const user of sessionUsers) {
      if (!access(user)) endSessions(db, user.id)
    }
  }
  retireIneligible()

  const admit = (
    identity: SsoSignIn,
    record: AuditRecord,
  ): number | Refusal => {
    if (!config) return 'no-access'
    const { issuer } = config
    const { sub, verifiedEmail } = identity
    const person = provisioned(sub)
    if (person && !person.active) return 'no-access'
    const claimRole = person ? null : roleForGroups(identity.groups, config)
    const staffRole = person ? person.role : claimRole
    const linked = db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM user WHERE sso_issuer = ? AND sso_sub = ?`,
      )
      .get(issuer, sub) as User | undefined
    if (linked) {
      if (linked.ssoClaimRole !== claimRole) {
        db.prepare('UPDATE user SET sso_claim_role = ? WHERE id = ?').run(
          claimRole,
          linked.id,
        )
      }
      if (!withStaffRole(linked, staffRole)) {
        endSessions(db, linked.id)
        return 'no-access'
      }
      if (
        verifiedEmail &&
        verifiedEmail !== linked.username &&
        !emailTaken(db, verifiedEmail, linked.id)
      ) {
        setEmail(db, linked, verifiedEmail, record)
      }
      return linked.id
    }

    // Only verified OIDC email can claim an existing account.
    const username =
      verifiedEmail ??
      `${SSO_USERNAME_PREFIX}${encodeURIComponent(identity.username ?? sub)}`
    const existing = db
      .prepare(`SELECT ${USER_COLUMNS} FROM user WHERE username = ?`)
      .get(username) as User | undefined
    if (existing) {
      if (!verifiedEmail || existing.ssoSub !== null) return 'conflict'
      if (!withStaffRole(existing, staffRole)) return 'no-access'
      linkSso(db, existing.id, issuer, sub, claimRole)
      record(existing, {
        action: 'user.sso_linked',
        subject: userSubject(existing.id),
        label: existing.username,
      })
      return existing.id
    }

    if (!staffRole) return 'no-access'
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO user (username, role, sso_issuer, sso_sub, sso_claim_role)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(username, staffRole, issuer, sub, claimRole)
    const id = Number(lastInsertRowid)
    record(
      { id, username },
      {
        action: 'user.sso_created',
        subject: userSubject(id),
        label: username,
        note: staffRole,
      },
    )
    return id
  }

  const pruneLogouts = (now: string) =>
    db.prepare('DELETE FROM sso_logout WHERE expires_at <= ?').run(now)

  const openSession = (
    identity: SsoSignIn,
    pending: PendingAdmission,
  ): { token: string } | Refusal => {
    const now = new Date().toISOString()
    if (pending.expiresAt <= now) return 'expired'
    return audit.write(record => {
      pruneLogouts(now)
      const ended = db
        .prepare(
          `SELECT 1 FROM sso_logout WHERE ${logoutTargets('?', '?')}
           AND (sid IS NOT NULL OR id > ?)`,
        )
        .get(identity.sub, identity.sid, pending.logoutCursor)
      if (ended) return 'signed-out'
      const account = admit(identity, record)
      return typeof account === 'string'
        ? account
        : { token: startSession(db, account, identity.sid) }
    })
  }

  const loggedOut = ({ jti, sub, sid }: SsoLogout) => {
    if (!config) return
    transact(db, () => {
      const now = new Date()
      pruneLogouts(now.toISOString())
      // Logout records outlive earlier pending sign-ins and accepted retries.
      const expiresAt = new Date(now.getTime() + SSO_PENDING_MS).toISOString()
      const { changes } = db
        .prepare(
          `INSERT INTO sso_logout (jti, sub, sid, expires_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (jti) DO NOTHING`,
        )
        .run(jti, sub, sid, expiresAt)
      if (!changes) return
      db.prepare(
        `DELETE FROM session WHERE EXISTS (
           SELECT 1 FROM user JOIN sso_logout ON sso_logout.jti = ?
           WHERE user.sso_issuer = ? AND user.id = session.user_id
             AND ${logoutTargets('user.sso_sub', 'session.sso_sid')}
         )`,
      ).run(jti, config.issuer)
    })
  }

  return {
    access,
    unlinkForInvitation,
    openSession,
    retireIneligible,
    loggedOut,
  }
}

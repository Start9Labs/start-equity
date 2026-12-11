import type { DatabaseSync } from 'node:sqlite'
import {
  EngineError,
  holderEquity,
  isIsoDate,
  ledgerEnd,
  OCF_COLLECTIONS,
  snapshot,
  type Package,
} from '@start-equity/engine'
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import helmet from 'helmet'
import {
  acceptInvitation,
  emailAddress,
  invite,
  invitedUser,
  SESSION_MAX_AGE_MS,
  signIn,
  signOut,
  userForToken,
  type User,
} from './auth.ts'
import type { Mailer } from './mail.ts'
import { ocfErrors } from './ocf.ts'

// Services sharing a hostname share cookies across ports, so the name is the app's own.
const COOKIE = 'start_equity_session'
const ATTEMPTS = 10
const WINDOW_MS = 15 * 60_000

type Authed = Request & { user: User; token: string }

const cookieToken = (req: Request) =>
  req.headers.cookie
    ?.split(';')
    .map(c => c.trim())
    .find(c => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1)

const isPackage = (value: unknown): value is Package => {
  if (!value || typeof value !== 'object') return false
  const pkg = value as Record<string, unknown>
  return (
    typeof pkg['issuer'] === 'object' &&
    OCF_COLLECTIONS.every(([collection]) => Array.isArray(pkg[collection]))
  )
}

const sessionUser = ({ username, role, stakeholderId }: User) => ({
  username,
  role,
  stakeholderId,
})

/** The API under `/_api`, and `web` (the built frontend) everywhere else when given. */
export function createApp(
  db: DatabaseSync,
  { web, mailer }: { web?: string; mailer?: Mailer } = {},
) {
  const attempts = new Map<string, { count: number; reset: number }>()

  const latest = () => {
    const row = db
      .prepare(
        'SELECT seq, package, created_at FROM package_version ORDER BY seq DESC LIMIT 1',
      )
      .get() as { seq: number; package: string; created_at: string } | undefined
    return row && { ...row, package: JSON.parse(row.package) as Package }
  }

  const users = () =>
    db
      .prepare(
        `SELECT user.id, user.username, user.role, user.stakeholder_id AS stakeholderId,
           user.holder_package_seq AS holderPackageSeq, user.created_at AS createdAt,
           user.password_hash IS NULL AS invited,
           invitation.expires_at AS invitationExpiresAt
         FROM user LEFT JOIN invitation ON invitation.user_id = user.id
         ORDER BY user.username`,
      )
      .all()
      .map(({ invited, ...user }) => ({ ...user, invited: !!invited }))

  /** Issues a new invitation, emailing it when it can; the link is always returned for the admin to pass on. */
  const sendInvitation = async (
    req: Request,
    user: { id: number; username: string },
  ) => {
    const { token, expiresAt } = invite(db, user.id, (req as Authed).user.id)
    const url = `${req.protocol}://${req.get('host')}/invite/${token}`
    const issuer = latest()?.package.issuer.legal_name
    let emailError: string | null = null
    if (mailer) {
      try {
        await mailer(
          user.username,
          `Your StartEquity invitation${issuer ? ` from ${issuer}` : ''}`,
          `${(req as Authed).user.username} invited you to see your equity${issuer ? ` in ${issuer}` : ''} on StartEquity.\n\nSet your password here before ${expiresAt.slice(0, 10)}:\n\n${url}\n`,
        )
      } catch (error) {
        emailError = (error as Error).message
      }
    }
    return {
      inviteUrl: url,
      expiresAt,
      emailed: !!mailer && !emailError,
      emailError,
    }
  }

  const importState = () => {
    const { importRevision, active, ...about } = db
      .prepare(
        `SELECT d.revision AS importRevision, d.draft IS NOT NULL AS active,
           s.username AS startedBy, d.started_at AS startedAt,
           u.username AS updatedBy, d.updated_at AS updatedAt
         FROM import_draft d
         LEFT JOIN user s ON s.id = d.started_by
         LEFT JOIN user u ON u.id = d.updated_by`,
      )
      .get() as {
      importRevision: number
      active: number
      startedBy: string | null
      startedAt: string | null
      updatedBy: string | null
      updatedAt: string | null
    }
    return { importRevision, importing: active ? about : null }
  }

  const expectedRevision = (value: unknown, res: Response) => {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
      return value
    res.status(400).json({ error: 'Expected an import revision' })
    return undefined
  }

  const importConflict = (res: Response) =>
    res.status(409).json({ error: 'The saved import has changed' })

  const clearImport = (revision: number) =>
    db
      .prepare(
        `UPDATE import_draft
         SET revision = revision + 1, draft = NULL, started_by = NULL, started_at = NULL,
           updated_by = NULL, updated_at = NULL
         WHERE revision = ?`,
      )
      .run(revision).changes

  const authenticate = (req: Request, res: Response, next: NextFunction) => {
    const token = cookieToken(req)
    const user = token ? userForToken(db, token) : undefined
    if (!token || !user) {
      res.status(401).json({ error: 'Sign in' })
      return
    }
    Object.assign(req, { user, token })
    next()
  }

  const setSession = (req: Request, res: Response, token: string) =>
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure,
      maxAge: SESSION_MAX_AGE_MS,
      path: '/',
    })

  const admin = (req: Request, res: Response, next: NextFunction) => {
    if ((req as Authed).user.role !== 'admin') {
      res.status(403).json({ error: 'Only an admin can do that' })
      return
    }
    next()
  }

  const app = express()
    .set('trust proxy', 'loopback, linklocal, uniquelocal')
    // StartOS and LAN installs serve over plain HTTP, where an upgrade would break every asset.
    .use(
      helmet({
        contentSecurityPolicy: {
          directives: { upgradeInsecureRequests: null },
        },
      }),
    )
    .use(express.json({ limit: '10mb' }))
    // A browser names the page that sent a write; one from another site is refused.
    .use('/_api', (req, res, next) => {
      const origin = req.headers.origin
      if (
        req.method !== 'GET' &&
        origin &&
        new URL(origin).host !== req.headers.host
      ) {
        res.status(403).json({ error: 'Cross-origin request' })
        return
      }
      next()
    })
    .get('/_api/health', (_req, res) => {
      res.json({ ok: true })
    })
    .post('/_api/session', (req, res) => {
      const key = req.ip ?? ''
      const now = Date.now()
      const entry = attempts.get(key)
      if (entry && entry.reset > now && entry.count >= ATTEMPTS) {
        res.status(429).json({ error: 'Too many attempts; try again later' })
        return
      }
      const { username, password } = req.body ?? {}
      const result =
        typeof username === 'string' && typeof password === 'string'
          ? signIn(db, username, password)
          : undefined
      if (!result) {
        attempts.set(
          key,
          entry && entry.reset > now
            ? { ...entry, count: entry.count + 1 }
            : { count: 1, reset: now + WINDOW_MS },
        )
        res.status(401).json({ error: 'Wrong username or password' })
        return
      }
      attempts.delete(key)
      setSession(req, res, result.token)
      res.json(sessionUser(result.user))
    })
    .get('/_api/session', authenticate, (req, res) => {
      res.json(sessionUser((req as Authed).user))
    })
    .delete('/_api/session', authenticate, (req, res) => {
      signOut(db, (req as Authed).token)
      res.clearCookie(COOKIE, { path: '/' })
      res.sendStatus(204)
    })
    .get('/_api/package', authenticate, (req, res) => {
      if ((req as Authed).user.role === 'holder') {
        res
          .status(403)
          .json({ error: 'Holders can only read their own equity' })
        return
      }
      const row = latest()
      res.set('Cache-Control', 'no-store').json({
        seq: row?.seq ?? null,
        savedAt: row?.created_at ?? null,
        package: row?.package ?? null,
        ...importState(),
      })
    })
    .get('/_api/my-equity', authenticate, (req, res) => {
      const { user } = req as Authed
      if (user.role !== 'holder') {
        res.status(403).json({ error: 'Only a holder can read this view' })
        return
      }
      const { asOf } = req.query
      if (!isIsoDate(asOf)) {
        res.status(400).json({ error: 'Expected an as-of date (YYYY-MM-DD)' })
        return
      }
      try {
        const row = latest()
        // Imported stakeholder IDs are local to a saved cap table version.
        const view =
          row && row.seq === user.holderPackageSeq
            ? holderEquity(row.package, user.stakeholderId, asOf)
            : null
        res.set('Cache-Control', 'no-store').json(view)
      } catch {
        res
          .status(422)
          .json({ error: 'Equity could not be computed for this date' })
      }
    })
    .put('/_api/package', authenticate, admin, (req, res) => {
      const { package: pkg, note, importRevision } = req.body ?? {}
      const revision =
        importRevision === undefined
          ? undefined
          : expectedRevision(importRevision, res)
      if (importRevision !== undefined && revision === undefined) return
      if (!isPackage(pkg) || typeof note !== 'string' || !note.trim()) {
        res.status(400).json({ error: 'Expected an OCF package and a note' })
        return
      }
      const invalid = ocfErrors(pkg)
      if (invalid.length) {
        res.status(422).json({
          error: `Not valid OCF: ${invalid.slice(0, 3).join('; ')}${invalid.length > 3 ? `; and ${invalid.length - 3} more` : ''}`,
        })
        return
      }
      try {
        const today = new Date().toISOString().slice(0, 10)
        const end = ledgerEnd(pkg, today)
        snapshot(pkg, today)
        if (end !== today) snapshot(pkg, end)
      } catch (error) {
        if (error instanceof EngineError) {
          res.status(422).json({ error: error.message })
          return
        }
        throw error
      }
      db.exec('BEGIN')
      let seq: number | undefined
      try {
        if (revision === undefined || clearImport(revision)) {
          const { lastInsertRowid } = db
            .prepare(
              'INSERT INTO package_version (package, note, created_by) VALUES (?, ?, ?)',
            )
            .run(JSON.stringify(pkg), note.trim(), (req as Authed).user.id)
          seq = Number(lastInsertRowid)
        }
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      if (seq === undefined) {
        importConflict(res)
        return
      }
      res.json({ seq, ...importState() })
    })
    .get('/_api/import', authenticate, admin, (_req, res) => {
      const { draft } = db.prepare('SELECT draft FROM import_draft').get() as {
        draft: string | null
      }
      res.json({
        ...importState(),
        draft: draft === null ? null : JSON.parse(draft),
      })
    })
    .put('/_api/import', authenticate, admin, (req, res) => {
      const { draft, importRevision } = req.body ?? {}
      const revision = expectedRevision(importRevision, res)
      if (revision === undefined) return
      if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
        res.status(400).json({ error: 'Expected an import draft' })
        return
      }
      const user = (req as Authed).user.id
      const now = new Date().toISOString()
      const { changes } = db
        .prepare(
          `UPDATE import_draft
           SET started_by = CASE WHEN draft IS NULL THEN ? ELSE started_by END,
             started_at = COALESCE(started_at, ?), updated_by = ?, updated_at = ?,
             draft = ?, revision = revision + 1
           WHERE revision = ?`,
        )
        .run(user, now, user, now, JSON.stringify(draft), revision)
      if (!changes) {
        importConflict(res)
        return
      }
      res.json(importState())
    })
    .delete('/_api/import', authenticate, admin, (req, res) => {
      const revision = expectedRevision(req.body?.importRevision, res)
      if (revision === undefined) return
      if (!clearImport(revision)) {
        importConflict(res)
        return
      }
      res.json(importState())
    })
    .get('/_api/users', authenticate, admin, (_req, res) => {
      res.json(users())
    })
    .post('/_api/users', authenticate, admin, async (req, res) => {
      const { email, role, stakeholderId, packageSeq } = req.body ?? {}
      const username = emailAddress(email)
      if (!username) {
        res.status(400).json({ error: 'Expected an email address' })
        return
      }
      if (role !== 'admin' && role !== 'viewer' && role !== 'holder') {
        res.status(400).json({ error: 'Expected a role' })
        return
      }
      const holder = role === 'holder'
      if (
        holder ? typeof stakeholderId !== 'string' : stakeholderId !== undefined
      ) {
        res
          .status(400)
          .json({ error: 'A holder, and only a holder, names a stakeholder' })
        return
      }
      const version = holder ? latest() : undefined
      if (holder && (!version || version.seq !== packageSeq)) {
        res.status(409).json({
          error: 'The cap table has changed. Reload before inviting a holder.',
        })
        return
      }
      if (
        version &&
        !version.package.stakeholders.some(s => s.id === stakeholderId)
      ) {
        res.status(400).json({ error: 'No such stakeholder' })
        return
      }
      const taken = db
        .prepare(
          `SELECT username FROM user WHERE username = ?
             OR (holder_package_seq = ? AND stakeholder_id = ?)`,
        )
        .get(username, version?.seq ?? null, holder ? stakeholderId : null) as
        { username: string } | undefined
      if (taken) {
        res.status(409).json({
          error:
            taken.username === username
              ? 'That email already has an account'
              : 'That stakeholder already has an account',
        })
        return
      }
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO user (username, role, stakeholder_id, holder_package_seq)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          username,
          role,
          holder ? stakeholderId : null,
          version?.seq ?? null,
        )
      res.status(201).json({
        id: Number(lastInsertRowid),
        ...(await sendInvitation(req, {
          id: Number(lastInsertRowid),
          username,
        })),
      })
    })
    .post(
      '/_api/users/:id/invitation',
      authenticate,
      admin,
      async (req, res) => {
        const user = db
          .prepare(
            'SELECT id, username FROM user WHERE id = ? AND password_hash IS NULL',
          )
          .get(Number(req.params['id'])) as
          { id: number; username: string } | undefined
        if (!user) {
          res
            .status(404)
            .json({ error: 'No user is waiting on an invitation there' })
          return
        }
        res.json(await sendInvitation(req, user))
      },
    )
    .patch('/_api/users/:id', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      const { role } = req.body ?? {}
      if (role !== 'admin' && role !== 'viewer') {
        res.status(400).json({ error: 'Expected admin or viewer' })
        return
      }
      if (id === (req as Authed).user.id) {
        res.status(409).json({ error: 'You cannot change your own role' })
        return
      }
      const { changes } = db
        .prepare(
          "UPDATE user SET role = ? WHERE id = ? AND role IN ('admin', 'viewer')",
        )
        .run(role, id)
      if (!changes) {
        res.status(404).json({ error: 'No admin or viewer there' })
        return
      }
      db.prepare('DELETE FROM session WHERE user_id = ?').run(id)
      res.json(users())
    })
    .delete('/_api/users/:id', authenticate, admin, (req, res) => {
      const id = Number(req.params['id'])
      if (id === (req as Authed).user.id) {
        res.status(409).json({ error: 'You cannot remove yourself' })
        return
      }
      if (!db.prepare('DELETE FROM user WHERE id = ?').run(id).changes) {
        res.sendStatus(404)
        return
      }
      res.json(users())
    })
    .get('/_api/invitations/:token', (req, res) => {
      const user = invitedUser(db, req.params['token'] ?? '')
      if (!user) {
        res.status(404).json({ error: 'This invitation has expired' })
        return
      }
      res.json({ username: user.username })
    })
    .post('/_api/invitations/:token', (req, res) => {
      const { password } = req.body ?? {}
      let result: ReturnType<typeof acceptInvitation>
      try {
        result =
          typeof password === 'string'
            ? acceptInvitation(db, req.params['token'] ?? '', password)
            : undefined
      } catch (error) {
        res.status(400).json({ error: (error as Error).message })
        return
      }
      if (!result) {
        res.status(404).json({ error: 'This invitation has expired' })
        return
      }
      setSession(req, res, result.token)
      res.json(sessionUser(result.user))
    })
    .use('/_api', (_req, res) => {
      res.sendStatus(404)
    })

  if (web) {
    app.use(express.static(web)).get('/{*path}', (_req, res) => {
      res.sendFile('index.html', { root: web })
    })
  }
  return app
}

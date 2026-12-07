import type { DatabaseSync } from 'node:sqlite'
import { EngineError, snapshot, type Package } from '@start-equity/engine'
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import helmet from 'helmet'
import {
  SESSION_MAX_AGE_MS,
  signIn,
  signOut,
  userForToken,
  type User,
} from './auth.ts'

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
    [
      'stakeholders',
      'stockClasses',
      'stockPlans',
      'vestingTerms',
      'valuations',
      'stockLegendTemplates',
      'financings',
      'documents',
      'transactions',
    ].every(key => Array.isArray(pkg[key]))
  )
}

/** The API under `/_api`, and `web` (the built frontend) everywhere else when given. */
export function createApp(db: DatabaseSync, web?: string) {
  const attempts = new Map<string, { count: number; reset: number }>()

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
      res.cookie(COOKIE, result.token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: req.secure,
        maxAge: SESSION_MAX_AGE_MS,
        path: '/',
      })
      res.json({ username: result.user.username, role: result.user.role })
    })
    .get('/_api/session', authenticate, (req, res) => {
      const { user } = req as Authed
      res.json({ username: user.username, role: user.role })
    })
    .delete('/_api/session', authenticate, (req, res) => {
      signOut(db, (req as Authed).token)
      res.clearCookie(COOKIE, { path: '/' })
      res.sendStatus(204)
    })
    .get('/_api/package', authenticate, (_req, res) => {
      const row = db
        .prepare(
          'SELECT seq, package, created_at FROM package_version ORDER BY seq DESC LIMIT 1',
        )
        .get() as
        { seq: number; package: string; created_at: string } | undefined
      res.json(
        row
          ? {
              seq: row.seq,
              savedAt: row.created_at,
              package: JSON.parse(row.package),
            }
          : { seq: null, savedAt: null, package: null },
      )
    })
    .put('/_api/package', authenticate, admin, (req, res) => {
      const { package: pkg, note } = req.body ?? {}
      if (!isPackage(pkg) || typeof note !== 'string' || !note.trim()) {
        res.status(400).json({ error: 'Expected an OCF package and a note' })
        return
      }
      try {
        snapshot(pkg, new Date().toISOString().slice(0, 10))
      } catch (error) {
        if (error instanceof EngineError) {
          res.status(422).json({ error: error.message })
          return
        }
        throw error
      }
      const { lastInsertRowid } = db
        .prepare(
          'INSERT INTO package_version (package, note, created_by) VALUES (?, ?, ?)',
        )
        .run(JSON.stringify(pkg), note.trim(), (req as Authed).user.id)
      res.json({ seq: Number(lastInsertRowid) })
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

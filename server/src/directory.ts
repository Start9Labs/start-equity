import { timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import express, {
  Router,
  type ErrorRequestHandler,
  type Response,
} from 'express'
import { emailAddress } from './auth.ts'
import { transact } from './db.ts'
import type { SsoSettings } from './sso.ts'

const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group'
const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse'
const ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error'
const SCIM_TYPE = 'application/scim+json'
const MAX_PAGE = 1000

type Json = Record<string, unknown>

interface DirectoryUser {
  id: string
  resource: Json
  createdAt: string
  updatedAt: string
}

interface DirectoryGroup {
  id: string
  displayName: string
  members: string[]
  createdAt: string
  updatedAt: string
}

class ScimError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const groupKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')

const isRecord = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const text = (value: unknown, field: string) => {
  if (typeof value !== 'string' || !value) {
    throw new ScimError(400, `${field} is required`)
  }
  return value
}

function userInput(body: unknown) {
  if (!isRecord(body)) throw new ScimError(400, 'Expected a SCIM user')
  if (typeof body['active'] !== 'boolean') {
    throw new ScimError(400, 'active is required')
  }
  text(body['userName'], 'userName')
  const emails = Array.isArray(body['emails']) ? body['emails'] : []
  const primary =
    emails.find(e => isRecord(e) && e['primary'] === true) ?? emails[0]
  const email = isRecord(primary) ? emailAddress(primary['value']) : undefined
  const { schemas: _schemas, id: _id, meta: _meta, ...resource } = body
  return {
    externalId: text(body['externalId'], 'externalId'),
    active: body['active'],
    email: email ?? null,
    resource,
  }
}

function groupInput(body: unknown) {
  if (!isRecord(body)) throw new ScimError(400, 'Expected a SCIM group')
  const members = Array.isArray(body['members']) ? body['members'] : []
  return {
    externalId: text(body['externalId'], 'externalId'),
    displayName: text(body['displayName'], 'displayName'),
    members: members.map(m =>
      text(isRecord(m) ? m['value'] : undefined, 'members.value'),
    ),
  }
}

/** The role a person's groups grant: admin over viewer, or none. */
export function roleForGroups(
  groups: readonly string[],
  settings: Pick<SsoSettings, 'adminGroups' | 'viewerGroups'>,
): 'admin' | 'viewer' | null {
  const names = new Set(groups.map(groupKey).filter(Boolean))
  if (settings.adminGroups.some(group => names.has(groupKey(group))))
    return 'admin'
  if (settings.viewerGroups.some(group => names.has(groupKey(group))))
    return 'viewer'
  return null
}

/** The provider's last delivered people and group memberships. */
export function directoryStore(db: DatabaseSync) {
  const user = (id: string): DirectoryUser | undefined => {
    const row = db
      .prepare(
        `SELECT id, resource, created_at AS createdAt, updated_at AS updatedAt
         FROM directory_user WHERE id = ? AND deleted_at IS NULL`,
      )
      .get(id) as
      (Omit<DirectoryUser, 'resource'> & { resource: string }) | undefined
    return row && { ...row, resource: JSON.parse(row.resource) as Json }
  }
  const group = (id: string): DirectoryGroup | undefined => {
    const row = db
      .prepare(
        `SELECT id, display_name AS displayName, created_at AS createdAt, updated_at AS updatedAt
         FROM directory_group WHERE id = ?`,
      )
      .get(id) as Omit<DirectoryGroup, 'members'> | undefined
    return (
      row && {
        ...row,
        members: (
          db
            .prepare('SELECT user_id FROM directory_member WHERE group_id = ?')
            .all(id) as { user_id: string }[]
        ).map(m => m.user_id),
      }
    )
  }
  return {
    user,
    group,
    users(offset: number, limit: number) {
      const ids = db
        .prepare(
          'SELECT id FROM directory_user WHERE deleted_at IS NULL ORDER BY id LIMIT ? OFFSET ?',
        )
        .all(limit, offset) as { id: string }[]
      const { total } = db
        .prepare(
          'SELECT count(*) AS total FROM directory_user WHERE deleted_at IS NULL',
        )
        .get() as { total: number }
      return { total, items: ids.map(({ id }) => user(id)!) }
    },
    groups(offset: number, limit: number) {
      const ids = db
        .prepare('SELECT id FROM directory_group ORDER BY id LIMIT ? OFFSET ?')
        .all(limit, offset) as { id: string }[]
      const { total } = db
        .prepare('SELECT count(*) AS total FROM directory_group')
        .get() as { total: number }
      return { total, items: ids.map(({ id }) => group(id)!) }
    },
    saveUser(input: ReturnType<typeof userInput>) {
      db.prepare(
        `INSERT INTO directory_user (id, email, active, resource) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET email = excluded.email,
           active = excluded.active, resource = excluded.resource, deleted_at = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      ).run(
        input.externalId,
        input.email,
        Number(input.active),
        JSON.stringify(input.resource),
      )
      return user(input.externalId)!
    },
    removeUser(id: string) {
      // A removed subject must not fall back to its OIDC groups.
      const { changes } = db
        .prepare(
          `UPDATE directory_user SET active = 0, email = NULL, resource = '{}',
             deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(id)
      if (!changes) return false
      db.prepare('DELETE FROM directory_member WHERE user_id = ?').run(id)
      return true
    },
    saveGroup(input: ReturnType<typeof groupInput>) {
      db.prepare(
        `INSERT INTO directory_group (id, display_name) VALUES (?, ?)
         ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      ).run(input.externalId, input.displayName)
      db.prepare('DELETE FROM directory_member WHERE group_id = ?').run(
        input.externalId,
      )
      for (const member of new Set(input.members)) {
        db.prepare(
          'INSERT INTO directory_member (group_id, user_id) VALUES (?, ?)',
        ).run(input.externalId, member)
      }
      return group(input.externalId)!
    },
    removeGroup(id: string) {
      return (
        db.prepare('DELETE FROM directory_group WHERE id = ?').run(id).changes >
        0
      )
    },
    /** The last provisioned profile and its current directory role. */
    person(sub: string, settings: SsoSettings) {
      const person = db
        .prepare('SELECT email, active FROM directory_user WHERE id = ?')
        .get(sub) as { email: string | null; active: number } | undefined
      if (!person) return undefined
      if (!person.active) return { ...person, role: null }
      const groups = db
        .prepare(
          `SELECT display_name FROM directory_group JOIN directory_member
             ON directory_member.group_id = directory_group.id
           WHERE directory_member.user_id = ?`,
        )
        .all(sub) as { display_name: string }[]
      return {
        ...person,
        role: roleForGroups(
          groups.map(g => g.display_name),
          settings,
        ),
      }
    },
  }
}

const meta = (resourceType: string, created: string, updated: string) => ({
  resourceType,
  created,
  lastModified: updated,
})

const userResource = ({
  id,
  resource,
  createdAt,
  updatedAt,
}: DirectoryUser) => ({
  ...resource,
  schemas: [USER_SCHEMA],
  id,
  externalId: id,
  meta: meta('User', createdAt, updatedAt),
})

const groupResource = ({
  id,
  displayName,
  members,
  createdAt,
  updatedAt,
}: DirectoryGroup) => ({
  schemas: [GROUP_SCHEMA],
  id,
  externalId: id,
  displayName,
  members: members.map(value => ({ value })),
  meta: meta('Group', createdAt, updatedAt),
})

const send = (res: Response, status: number, body: unknown) =>
  res.status(status).type(SCIM_TYPE).send(JSON.stringify(body))

function page(query: Json) {
  const number = (value: unknown, fallback: number) => {
    const n = Number(value)
    return Number.isInteger(n) ? n : fallback
  }
  const start = Math.max(number(query['startIndex'], 1), 1)
  const count = Math.min(
    Math.max(number(query['count'], MAX_PAGE), 0),
    MAX_PAGE,
  )
  return { start, count }
}

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Directory writes and the session revocations they require commit together. */
export function scimApi(
  db: DatabaseSync,
  token: string,
  retireIneligible: () => void,
): Router {
  const directory = directoryStore(db)
  const write = <T>(change: () => T): T =>
    transact(db, () => {
      const result = change()
      retireIneligible()
      return result
    })
  const router = Router()
  router.use((req, _res, next) => {
    const [scheme, presented] = (req.headers.authorization ?? '').split(' ')
    if (scheme !== 'Bearer' || !presented || !sameToken(presented, token)) {
      throw new ScimError(401, 'A valid SCIM bearer token is required')
    }
    next()
  })
  router.use(
    express.json({ type: [SCIM_TYPE, 'application/json'], limit: '1mb' }),
  )
  const list = <T>(
    query: Json,
    read: (offset: number, limit: number) => { total: number; items: T[] },
  ) => {
    const { start, count } = page(query)
    const { total, items } = read(start - 1, count)
    return {
      schemas: [LIST_SCHEMA],
      totalResults: total,
      startIndex: start,
      itemsPerPage: items.length,
      Resources: items,
    }
  }
  const saveUser = (input: ReturnType<typeof userInput>) =>
    write(() => directory.saveUser(input))

  router.get('/Users', (req, res) => {
    send(
      res,
      200,
      list(req.query, (offset, limit) => {
        const { total, items } = directory.users(offset, limit)
        return { total, items: items.map(userResource) }
      }),
    )
  })
  router.get('/Users/:id', (req, res) => {
    const found = directory.user(req.params.id)
    if (!found) throw new ScimError(404, 'No such user')
    send(res, 200, userResource(found))
  })
  router.post('/Users', (req, res) => {
    send(res, 201, userResource(saveUser(userInput(req.body))))
  })
  router.put('/Users/:id', (req, res) => {
    const input = userInput(req.body)
    if (input.externalId !== req.params.id) {
      throw new ScimError(400, 'externalId must name the user being replaced')
    }
    if (!directory.user(req.params.id)) throw new ScimError(404, 'No such user')
    send(res, 200, userResource(saveUser(input)))
  })
  router.delete('/Users/:id', (req, res) => {
    if (!write(() => directory.removeUser(req.params.id))) {
      throw new ScimError(404, 'No such user')
    }
    res.sendStatus(204)
  })

  router.get('/Groups', (req, res) => {
    send(
      res,
      200,
      list(req.query, (offset, limit) => {
        const { total, items } = directory.groups(offset, limit)
        return { total, items: items.map(groupResource) }
      }),
    )
  })
  router.get('/Groups/:id', (req, res) => {
    const found = directory.group(req.params.id)
    if (!found) throw new ScimError(404, 'No such group')
    send(res, 200, groupResource(found))
  })
  router.post('/Groups', (req, res) => {
    const input = groupInput(req.body)
    send(res, 201, groupResource(write(() => directory.saveGroup(input))))
  })
  router.put('/Groups/:id', (req, res) => {
    const input = groupInput(req.body)
    if (input.externalId !== req.params.id) {
      throw new ScimError(400, 'externalId must name the group being replaced')
    }
    if (!directory.group(req.params.id))
      throw new ScimError(404, 'No such group')
    send(res, 200, groupResource(write(() => directory.saveGroup(input))))
  })
  router.delete('/Groups/:id', (req, res) => {
    if (!write(() => directory.removeGroup(req.params.id))) {
      throw new ScimError(404, 'No such group')
    }
    res.sendStatus(204)
  })

  router.use(() => {
    throw new ScimError(404, 'StartEquity serves SCIM Users and Groups only')
  })
  const failed: ErrorRequestHandler = (error, _req, res, _next) => {
    const status =
      error instanceof ScimError
        ? error.status
        : typeof error?.status === 'number' && error.status < 500
          ? error.status
          : 500
    send(res, status, {
      schemas: [ERROR_SCHEMA],
      status: String(status),
      detail:
        status >= 500
          ? 'StartEquity could not apply the change'
          : (error as Error).message,
    })
  }
  router.use(failed)
  return router
}

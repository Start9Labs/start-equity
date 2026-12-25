import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'
import { smtpMailer } from './mail.ts'
import { providedService } from './signing/store.ts'
import { ssoClient, ssoSettings } from './sso.ts'

const port = Number(process.env['PORT'] ?? 3000)
const web = fileURLToPath(
  new URL('../../web/dist/web/browser/', import.meta.url),
)

const data = process.env['DATA_DIR'] ?? 'data'

createApp(openDatabase(data), {
  web,
  mailer: smtpMailer(process.env),
  publicOrigin: process.env['PUBLIC_ORIGIN'],
  files: join(data, 'documents'),
  signingService: providedService(process.env),
  sso: (settings => settings && { settings, client: ssoClient(settings) })(
    ssoSettings(process.env),
  ),
}).listen(port, () => {
  console.log(`start-equity listening on ${port}`)
})

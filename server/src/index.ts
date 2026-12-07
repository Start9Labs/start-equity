import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'

const port = Number(process.env['PORT'] ?? 3000)
const web = fileURLToPath(
  new URL('../../web/dist/web/browser/', import.meta.url),
)

createApp(openDatabase(process.env['DATA_DIR'] ?? 'data'), web).listen(
  port,
  () => {
    console.log(`start-equity listening on ${port}`)
  },
)

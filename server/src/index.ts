import express from 'express'
import helmet from 'helmet'
import { fileURLToPath } from 'node:url'

const port = Number(process.env.PORT ?? 3000)
const web = fileURLToPath(
  new URL('../../web/dist/web/browser/', import.meta.url),
)

express()
  .use(helmet())
  .get('/_api/health', (_req, res) => {
    res.json({ ok: true })
  })
  .use('/_api', (_req, res) => {
    res.sendStatus(404)
  })
  .use(express.static(web))
  .get('/{*path}', (_req, res) => {
    res.sendFile('index.html', { root: web })
  })
  .listen(port, () => {
    console.log(`start-equity listening on ${port}`)
  })

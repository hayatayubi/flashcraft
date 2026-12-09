import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const dataDirectory = process.env.FLASHCRAFT_DATA_DIR || path.join(projectRoot, 'server', 'data')
const usersFile = path.join(dataDirectory, 'users.json')
const statesFile = path.join(dataDirectory, 'states.json')
const imagesDirectory = path.join(dataDirectory, 'images')
const imageTypes = {
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
}
const port = Number(process.env.PORT || 3001)

function ensureDataStore() {
  if (!fs.existsSync(dataDirectory)) {
    fs.mkdirSync(dataDirectory, { recursive: true })
  }

  fs.mkdirSync(imagesDirectory, { recursive: true })

  if (!fs.existsSync(usersFile)) {
    writeJson(usersFile, [])
  }

  if (!fs.existsSync(statesFile)) {
    writeJson(statesFile, {})
  }
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(filePath, value) {
  const tempFile = `${filePath}.tmp`
  fs.writeFileSync(tempFile, JSON.stringify(value, null, 2))
  fs.renameSync(tempFile, filePath)
}

function sanitizeUser(user) {
  return {
    createdAt: user.createdAt,
    email: user.email,
    id: user.id,
    name: user.name,
  }
}

function ensureLocalUser() {
  const users = readJson(usersFile, [])
  if (users.length > 0) return users[0]

  const localUser = {
    createdAt: new Date().toISOString(),
    email: 'local@flashcraft.app',
    id: crypto.randomUUID(),
    name: 'You',
    passwordHash: '',
  }
  users.push(localUser)
  writeJson(usersFile, users)

  const states = readJson(statesFile, {})
  if (!states[localUser.id]) {
    states[localUser.id] = {
      activeDeckId: null,
      cards: [],
      decks: [],
      updatedAt: new Date().toISOString(),
    }
    writeJson(statesFile, states)
  }
  return localUser
}

// Flashcraft is a single-person Mac app: every request belongs to the one local user.
function requireUser(request, _response, next) {
  request.user = ensureLocalUser()
  next()
}

function validateStatePayload(state) {
  if (!state || typeof state !== 'object') return false
  if (!Array.isArray(state.decks) || !Array.isArray(state.cards)) return false
  if (!(typeof state.activeDeckId === 'string' || state.activeDeckId === null)) return false
  if (state.folders !== undefined && !Array.isArray(state.folders)) return false
  return true
}

ensureDataStore()

const app = express()

app.use(express.json({ limit: '25mb' }))

app.get('/api/health', (_request, response) => {
  response.json({ ok: true })
})

app.get('/api/session', (_request, response) => {
  response.json({ user: sanitizeUser(ensureLocalUser()) })
})

app.get('/api/app-state', requireUser, (request, response) => {
  const states = readJson(statesFile, {})
  response.json({ state: states[request.user.id] ?? null })
})

app.put('/api/app-state', requireUser, (request, response) => {
  const state = request.body?.state
  if (!validateStatePayload(state)) {
    response.status(400).json({ error: 'State payload is invalid.' })
    return
  }

  const states = readJson(statesFile, {})
  states[request.user.id] = {
    ...state,
    updatedAt: new Date().toISOString(),
  }
  writeJson(statesFile, states)
  response.json({ ok: true, savedAt: states[request.user.id].updatedAt })
})

// Card pictures are stored as separate files so they never bloat the deck data.
app.post('/api/images', requireUser, express.raw({ limit: '25mb', type: 'image/*' }), (request, response) => {
  const contentType = String(request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  const extension = imageTypes[contentType]
  if (!extension || !Buffer.isBuffer(request.body) || request.body.length === 0) {
    response.status(400).json({ error: 'That file is not a supported image.' })
    return
  }

  const fileName = `${crypto.randomUUID()}.${extension}`
  fs.writeFileSync(path.join(imagesDirectory, fileName), request.body)
  response.status(201).json({ url: `/api/images/${fileName}` })
})

app.get('/api/images/:fileName', requireUser, (request, response) => {
  const { fileName } = request.params
  if (!/^[0-9a-f-]{36}\.[a-z]{3,4}$/.test(fileName)) {
    response.status(404).end()
    return
  }
  response.sendFile(path.join(imagesDirectory, fileName), { maxAge: '365d', immutable: true }, (error) => {
    if (error && !response.headersSent) response.status(404).end()
  })
})

const distDirectory = process.env.FLASHCRAFT_DIST_DIR || path.join(projectRoot, 'dist')
if ((process.env.NODE_ENV === 'production' || process.env.FLASHCRAFT_SERVE_STATIC === '1') && fs.existsSync(distDirectory)) {
  app.use(express.static(distDirectory))
  app.get(/^(?!\/api).*/, (_request, response) => {
    response.sendFile(path.join(distDirectory, 'index.html'))
  })
}

// Only accept connections from this Mac, never from other devices on the network.
const host = process.env.FLASHCRAFT_HOST || '127.0.0.1'

export function startServer({ port: customPort } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(customPort ?? port, host)
    server.once('error', reject)
    server.once('listening', () => {
      const address = server.address()
      const boundPort = typeof address === 'object' && address ? address.port : port
      console.log(`Flashcraft server running on http://${host}:${boundPort}`)
      resolve({ server, port: boundPort })
    })
  })
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename
if (isDirectRun) {
  startServer()
}

import { app, BrowserWindow, dialog, Menu, MenuItem, shell } from 'electron'
import updaterPackage from 'electron-updater'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const isDev = !app.isPackaged

// Decks have always lived in "Application Support/flashcraft" (lowercase, from package.json's name).
// Pin that folder explicitly, then set the display name so menus read "Quit Flashcraft".
if (!process.argv.some((arg) => arg.startsWith('--user-data-dir'))) {
  app.setPath('userData', path.join(app.getPath('appData'), 'flashcraft'))
}
app.setName('Flashcraft')

const userDataDir = app.getPath('userData')
const dataDirectory = path.join(userDataDir, 'data')
fs.mkdirSync(dataDirectory, { recursive: true })

loadUserEnvFile(path.join(userDataDir, '.env'))

process.env.FLASHCRAFT_DATA_DIR = dataDirectory
process.env.FLASHCRAFT_SERVE_STATIC = '1'
process.env.NODE_ENV = isDev ? 'development' : 'production'
process.env.PORT = process.env.PORT || '58231'

if (!isDev) {
  process.env.FLASHCRAFT_DIST_DIR = path.join(process.resourcesPath, 'app-dist')
}

function loadUserEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return
  const text = fs.readFileSync(filePath, 'utf8')
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (key && process.env[key] === undefined) process.env[key] = value
  }
}

let mainWindow = null
let serverInfo = null

// Only one copy of Flashcraft may run, so two windows never overwrite each other's saves.
const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
}

// Right-click menu with spelling suggestions, plus the usual edit actions.
function attachContextMenu(window) {
  window.webContents.on('context-menu', (_event, params) => {
    const menu = new Menu()
    const { editFlags } = params

    if (params.misspelledWord) {
      const suggestions = params.dictionarySuggestions ?? []
      for (const suggestion of suggestions.slice(0, 6)) {
        menu.append(
          new MenuItem({
            label: suggestion,
            click: () => window.webContents.replaceMisspelling(suggestion),
          }),
        )
      }
      if (!suggestions.length) {
        menu.append(new MenuItem({ enabled: false, label: 'No spelling suggestions' }))
      }
      menu.append(
        new MenuItem({
          label: 'Learn Spelling',
          click: () => window.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
        }),
      )
      menu.append(new MenuItem({ type: 'separator' }))
    }

    if (params.isEditable) {
      menu.append(new MenuItem({ enabled: editFlags.canCut, label: 'Cut', role: 'cut' }))
      menu.append(new MenuItem({ enabled: editFlags.canCopy, label: 'Copy', role: 'copy' }))
      menu.append(new MenuItem({ enabled: editFlags.canPaste, label: 'Paste', role: 'paste' }))
      menu.append(new MenuItem({ enabled: editFlags.canSelectAll, label: 'Select All', role: 'selectAll' }))
    } else if (params.selectionText.trim()) {
      menu.append(new MenuItem({ label: 'Copy', role: 'copy' }))
    }

    if (menu.items.length) menu.popup({ window })
  })
}

async function bootServer() {
  const serverEntry = path.join(__dirname, '..', 'server', 'index.mjs')
  const { startServer } = await import(pathToFileURL(serverEntry).href)
  serverInfo = await startServer()
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Flashcraft',
    backgroundColor: '#faf8f5',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  attachContextMenu(mainWindow)

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  const url = `http://localhost:${serverInfo.port}/`
  mainWindow.loadURL(url)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

// ---------- Automatic updates ----------
// New versions come from the GitHub releases (latest-mac.yml + the zip). The update downloads in the
// background; the user picks "Restart Now" or it installs the next time they quit. Their decks live in
// Application Support, outside the app, so updating never touches them.

const { autoUpdater } = updaterPackage
let manualUpdateCheck = false

function showUpdateMessage(options) {
  return mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options)
}

function setupAutoUpdates() {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('update-available', () => {
    if (!manualUpdateCheck) return
    manualUpdateCheck = false
    showUpdateMessage({
      type: 'info',
      message: 'A new version of Flashcraft is downloading',
      detail: 'Flashcraft will let you know when it is ready to install.',
    })
  })

  autoUpdater.on('update-not-available', () => {
    if (!manualUpdateCheck) return
    manualUpdateCheck = false
    showUpdateMessage({
      type: 'info',
      message: 'Flashcraft is up to date',
      detail: `Version ${app.getVersion()} is the newest version.`,
    })
  })

  autoUpdater.on('error', () => {
    if (!manualUpdateCheck) return
    manualUpdateCheck = false
    showUpdateMessage({
      type: 'warning',
      message: 'Flashcraft could not check for updates',
      detail: 'Check your internet connection and try again.',
    })
  })

  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await showUpdateMessage({
      type: 'info',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `Flashcraft ${info.version} is ready to install`,
      detail: 'Restart now to update, or it will install the next time you quit Flashcraft. Your decks and progress are kept.',
    })
    if (response === 0) autoUpdater.quitAndInstall()
  })

  const check = () => autoUpdater.checkForUpdates().catch(() => {})
  setTimeout(check, 5000)
  setInterval(check, 6 * 60 * 60 * 1000)
}

function checkForUpdatesNow() {
  if (!app.isPackaged) {
    showUpdateMessage({ type: 'info', message: 'Updates only work in the installed app.' })
    return
  }
  manualUpdateCheck = true
  autoUpdater.checkForUpdates().catch(() => {})
}

function buildMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: checkForUpdatesNow },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'Open Data Folder',
          click: () => shell.openPath(dataDirectory),
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(async () => {
  if (!hasInstanceLock) return
  buildMenu()
  try {
    await bootServer()
  } catch (error) {
    const portInUse = error && error.code === 'EADDRINUSE'
    dialog.showErrorBox(
      'Flashcraft could not start',
      portInUse
        ? `Another app is already using port ${process.env.PORT}, which Flashcraft needs to store your decks. Quit that app (or restart your Mac) and open Flashcraft again.`
        : `Something went wrong starting Flashcraft's storage: ${error?.message ?? error}`,
    )
    app.quit()
    return
  }
  createWindow()
  setupAutoUpdates()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

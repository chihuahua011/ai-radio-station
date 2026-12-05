const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron')
const { spawn } = require('node:child_process')
const readline = require('node:readline')
const path = require('node:path')
const fs = require('node:fs')

let win = null
let station = null // the running show, if any
let authorizing = null

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json')

function loadFolder() {
  try { return JSON.parse(fs.readFileSync(settingsPath(), 'utf8')).folder ?? null } catch { return null }
}

function saveFolder(folder) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true })
  fs.writeFileSync(settingsPath(), JSON.stringify({ folder }))
}

function emit(message) {
  if (win && !win.isDestroyed()) win.webContents.send('station', message)
}

/** Starts the engine inside the station folder, so .env and relative tool paths resolve there. */
function engine(mode, onMessage) {
  const [cmd, args] = app.isPackaged
    ? [path.join(process.resourcesPath, 'radio-engine'), [mode]]
    : ['bun', [path.join(__dirname, '..', 'src', 'headless.ts'), mode]]
  const child = spawn(cmd, args, { cwd: loadFolder(), stdio: ['pipe', 'pipe', 'pipe'] })
  readline.createInterface({ input: child.stdout }).on('line', line => {
    try { onMessage(JSON.parse(line)) } catch { /* not a protocol line */ }
  })
  readline.createInterface({ input: child.stderr }).on('line', text => onMessage({ type: 'log', level: 'error', text }))
  child.stdin.on('error', () => {})
  child.on('error', err => onMessage({ type: 'fatal', text: `Could not start the engine: ${err.message}` }))
  return child
}

function info() {
  const folder = loadFolder()
  if (!folder || !fs.existsSync(folder)) return Promise.resolve({ folder: null, running: false })
  return new Promise(resolve => {
    let result = { problems: ['The engine did not respond.'] }
    const child = engine('info', message => {
      if (message.type === 'info') result = message
      if (message.type === 'fatal') result = { problems: [message.text] }
    })
    child.on('close', () => resolve({ ...result, folder, running: station !== null }))
  })
}

ipcMain.handle('info', info)

ipcMain.handle('chooseFolder', async () => {
  if (station) return
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose the folder with your show.yaml and .env',
    properties: ['openDirectory', 'showHiddenFiles'],
  })
  if (!result.canceled) saveFolder(result.filePaths[0])
})

ipcMain.handle('editShow', () => {
  const folder = loadFolder()
  if (folder) return shell.openPath(path.join(folder, 'show.yaml'))
})

/** Runs a one-off engine mode and returns its reply. */
function ask(mode, input) {
  return new Promise(resolve => {
    let reply = { type: 'fatal', text: 'The engine did not respond.' }
    const child = engine(mode, message => {
      if (message.type !== 'log') reply = message
    })
    child.stdin.end(input)
    child.on('close', () => resolve(reply))
  })
}

ipcMain.handle('getConfig', () => ask('get-config'))

ipcMain.handle('saveConfig', async (_event, config) => {
  const reply = await ask('save-config', JSON.stringify(config))
  if (reply.type === 'saved') station?.stdin.write(JSON.stringify({ name: 'reload' }) + '\n')
  return reply
})

ipcMain.handle('connectSpotify', () => {
  if (authorizing) return
  return new Promise(resolve => {
    authorizing = engine('auth', message => {
      if (message.type === 'fatal') emit(message)
    })
    authorizing.on('close', () => { authorizing = null; resolve() })
  })
})

ipcMain.handle('start', () => {
  if (station || !loadFolder()) return
  const child = engine('run', emit)
  station = child
  child.on('close', () => {
    if (station === child) station = null
    emit({ type: 'stopped' })
  })
})

ipcMain.on('command', (_event, command) => {
  station?.stdin.write(JSON.stringify(command) + '\n')
})

/** Asks the show to sign off, and forces it after 20 seconds. */
function stopStation() {
  const child = station
  if (!child) return Promise.resolve()
  return new Promise(resolve => {
    const force = setTimeout(() => child.kill('SIGKILL'), 20_000)
    child.on('close', () => { clearTimeout(force); resolve() })
    child.stdin.write(JSON.stringify({ name: 'stop' }) + '\n')
  })
}

function createWindow() {
  win = new BrowserWindow({
    width: 400,
    height: 720,
    minWidth: 340,
    minHeight: 560,
    backgroundColor: '#22252a',
    icon: path.join(__dirname, 'icon.png'),
    title: 'AI Radio',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs') },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.loadFile(path.join(__dirname, 'ui', 'dist', 'index.html'))

  // Closing the window signs off first, so the music doesn't keep playing
  let closing = false
  win.on('close', event => {
    if (!station || closing) return
    event.preventDefault()
    closing = true
    emit({ type: 'closing' })
    stopStation().then(() => win.destroy())
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => { win?.restore(); win?.focus() })
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    createWindow()
  })
  app.on('window-all-closed', () => app.quit())
}

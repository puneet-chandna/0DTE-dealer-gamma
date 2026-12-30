'use strict';

const { app, BrowserWindow, Menu, nativeTheme, screen, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, watchShared } = require('./server');
const { fitWindow } = require('./windowState');

const SOURCE = 'https://github.com/puneet-chandna/rehedge';
const STATE_FILE = () => path.join(app.getPath('userData'), 'window.json');
const PROGRAM = path.join(
  app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', 'build'),
  'server', process.platform === 'win32' ? 'rehedge-server.exe' : 'rehedge-server',
);

let window = null;
let server = null;
let address = null;
let stopWatching = () => {};
let connecting = false;
let quitting = false;

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')); } catch { return null; }
}

function saveState() {
  if (!window || window.isDestroyed()) return;
  const state = { ...window.getNormalBounds(), maximized: window.isMaximized() };
  try { fs.writeFileSync(STATE_FILE(), JSON.stringify(state)); } catch (error) { console.error('Window size not saved:', error.message); }
}

function showStatus(problem) {
  return window?.loadFile(path.join(__dirname, 'status.html'), problem ? { query: { problem } } : undefined)
    .catch((error) => console.error('Status page not shown:', error.message));
}

async function connect({ restarted = false } = {}) {
  if (connecting) return;
  connecting = true;
  address = null;
  stopWatching();
  await showStatus();
  await server?.stop(); // The page can fail to load while our server still runs.
  if (quitting) return;
  const started = Date.now();
  server = startServer(PROGRAM, [], {
    onExit: () => {
      if (quitting) return;
      // Bring the data back once by itself. If it keeps stopping, say so instead of looping.
      if (Date.now() - started > 60_000 || !restarted) void connect({ restarted: true });
      else void showStatus('The data server keeps stopping.');
    },
  });
  try {
    const ready = await server.ready;
    address = ready.address;
    // The page came from a copy started with `rehedge`. When that one closes, start our own.
    if (ready.shared) stopWatching = watchShared(address, () => { if (!quitting) void connect(); });
  } catch (error) {
    connecting = false;
    if (!quitting) await showStatus(error.message);
    return;
  }
  connecting = false;
  await window?.webContents.executeJavaScript('leave()').catch(() => {}); // Only the look of it.
  await window?.loadURL(`${address}/dashboard/`).catch(() => {}); // did-fail-load handles this.
}

/** Only this app's own pages open in the window. Web links go to the browser. */
function guardNavigation(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (address && new URL(url).origin === address) return;
    event.preventDefault();
    if (url === 'rehedge:retry') void connect();
    else if (url.startsWith('https://')) void shell.openExternal(url);
  });
  // A reload can find that server gone before the watch does.
  contents.on('did-fail-load', (_event, code, _reason, url, isMainFrame) => {
    const ABORTED = -3;
    if (isMainFrame && code !== ABORTED && address && url.startsWith(address) && !quitting) void connect();
  });
  contents.session.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
}

function createWindow() {
  const state = fitWindow(readState(), screen.getAllDisplays().map((display) => display.workArea), screen.getPrimaryDisplay().workArea);
  window = new BrowserWindow({
    ...state.bounds,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#141414',
    title: app.name,
    icon: process.platform === 'linux' ? path.join(__dirname, '..', 'icon', 'icon.png') : undefined,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // The loading page draws itself from nothing, so ready-to-show would come too late. Maximizing
  // also shows the window. Both wait for the page, or people see a white flash.
  window.webContents.once('did-finish-load', () => { if (state.maximized) window.maximize(); else window.show(); });
  window.on('close', saveState);
  window.on('closed', () => { window = null; });
  guardNavigation(window.webContents);
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit' }] }]),
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [
      { label: `Version ${app.getVersion()}`, enabled: false },
      { label: 'Release notes', click: () => shell.openExternal(`${SOURCE}/releases`) },
      { label: 'Report a problem', click: () => shell.openExternal(`${SOURCE}/issues`) },
    ] },
  ]));
}

/** apt updates the .deb. The AppImage and the signed Mac app replace themselves when they close. */
function checkForUpdates() {
  const updatesItself = process.env.APPIMAGE || (process.platform === 'darwin' && require('../package.json').signed);
  if (!app.isPackaged || !updatesItself) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.on('error', (error) => console.error('Update check failed:', error.message));
  void autoUpdater.checkForUpdatesAndNotify().catch(() => {});
}

// Macs ignore capitals in file names, so the default folder would be the one that holds the captures.
app.setPath('userData', path.join(app.getPath('appData'), 'rehedge-desktop'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    if (!server) return;
    // Let the server finish writing its last capture.
    event.preventDefault();
    void server.stop().then(() => app.quit());
  });
  nativeTheme.themeSource = 'dark'; // The title bar matches the page, which is always dark.
  void app.whenReady().then(() => {
    buildMenu();
    createWindow();
    checkForUpdates();
    return connect();
  });
}

const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

let mainWindow;

function prepareUserConfig() {
  const userDir = app.getPath('userData');
  fs.mkdirSync(userDir, { recursive: true });
  const envPath = path.join(userDir, '.env');
  if (!fs.existsSync(envPath)) {
    const template = fs.readFileSync(path.join(app.getAppPath(), '.env.example'), 'utf8');
    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(envPath, template.replace('replace-with-a-long-random-secret', token), { mode: 0o600 });
  }
  return { userDir, envPath };
}

async function startBackend() {
  const { userDir, envPath } = prepareUserConfig();
  process.env.DOTENV_CONFIG_PATH = envPath;
  process.env.ULTRON_DATA_DIR = path.join(userDir, 'data');
  process.env.HOST = '127.0.0.1';
  process.env.PORT = '3030';
  await import(pathToFileURL(path.join(app.getAppPath(), 'server.js')).href);
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:3030/api/health');
      if (response.ok) return true;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return false;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 900,
    minHeight: 650,
    title: 'PROJECT ULTRON',
    backgroundColor: '#090b10',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  mainWindow.loadURL('http://127.0.0.1:3030');
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  try {
    await startBackend();
    if (await waitForServer()) createWindow();
    else app.quit();
  } catch (error) {
    console.error('Could not start the ULTRON backend:', error);
    app.quit();
  }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

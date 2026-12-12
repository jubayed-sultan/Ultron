import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3030);
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_TOKEN = process.env.ULTRON_ADMIN_TOKEN || '';
const DATA_DIR = process.env.ULTRON_DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'ultron-store.json');

const ENV_FILE = process.env.DOTENV_CONFIG_PATH || path.join(__dirname, '.env');
function encodeEnvValue(value) {
  return `"${String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`;
}
async function persistProviderSettings(settings) {
  let current = {};
  try { current = dotenv.parse(await fs.readFile(ENV_FILE, 'utf8')); } catch {}
  const next = { ...current, ...settings };
  const content = Object.entries(next).map(([key, value]) => `${key}=${encodeEnvValue(value)}`).join('\n') + '\n';
  await fs.mkdir(path.dirname(ENV_FILE), { recursive: true });
  await fs.writeFile(ENV_FILE, content, { mode: 0o600 });
  for (const [key, value] of Object.entries(settings)) process.env[key] = String(value ?? '');
}

if (!ADMIN_TOKEN || ADMIN_TOKEN.length < 24) {
  console.error('Set ULTRON_ADMIN_TOKEN in .env to a random value of at least 24 characters.');
  process.exit(1);
}
if (HOST !== '127.0.0.1' && process.env.ALLOW_REMOTE_BIND !== 'true') {
  console.error('Refusing non-local bind. Set ALLOW_REMOTE_BIND=true only when protected by a private VPN/firewall.');
  process.exit(1);
}

app.disable('x-powered-by');
const allowedOrigins = new Set(['capacitor://localhost', 'http://localhost', 'https://localhost', ...(process.env.ULTRON_CORS_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean)]);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const emptyStore = () => ({ memories: [], conversations: [], devices: [], pairingCodes: [], commands: [] });

async function loadStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    return JSON.parse(await fs.readFile(DB_FILE, 'utf8'));
  } catch {
    const initial = emptyStore();
    await saveStore(initial);
    return initial;
  }
}
async function saveStore(store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  await fs.rename(tmp, DB_FILE);
}
let store = await loadStore();
const now = () => new Date().toISOString();
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const safeEqual = (a, b) => {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
};

function adminAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!safeEqual(token, ADMIN_TOKEN)) return res.status(401).json({ error: 'Unauthorized' });
  next();
}
function deviceAuth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const device = store.devices.find(d => safeEqual(d.token, token) && d.revokedAt == null);
  if (!device) return res.status(401).json({ error: 'Invalid or revoked device token' });
  req.device = device;
  next();
}
function publicDevice(d) {
  return { id: d.id, name: d.name, platform: d.platform, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt, revokedAt: d.revokedAt || null };
}

app.get('/api/health', (_req, res) => res.json({
  ok: true,
  app: 'ULTRON Local Command Center',
  aiConfigured: Boolean(process.env.AI_BASE_URL && process.env.AI_API_KEY),
  storage: 'local-json',
  remoteBinding: HOST !== '127.0.0.1'
}));

let discoveredModelCache = { base: '', model: null, checkedAt: 0 };
async function discoverModel(base, key) {
  if (discoveredModelCache.base === base && Date.now() - discoveredModelCache.checkedAt < 10 * 60 * 1000) return discoveredModelCache.model;
  let model = null;
  try {
    const response = await fetch(base.replace(/\/+$/, '') + '/models', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000)
    });
    if (response.ok) {
      const data = await response.json().catch(() => ({}));
      model = Array.isArray(data?.data) ? (data.data.find(item => item?.id)?.id || null) : null;
    }
  } catch {}
  discoveredModelCache = { base, model, checkedAt: Date.now() };
  return model;
}

app.post('/api/chat', adminAuth, async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message || message.length > 12000) return res.status(400).json({ error: 'Message must be 1-12000 characters.' });
  const base = process.env.AI_BASE_URL;
  const key = process.env.AI_API_KEY;
  if (!base || !key) return res.status(503).json({ error: 'AI provider is not configured. Set API Base URL and API Key in ULTRON settings.' });

  try {
    const endpoint = base.replace(/\/+$/, '') + '/chat/completions';
    const model = await discoverModel(base, key);
    const payload = {
      ...(model ? { model } : {}),
      messages: [
        { role: 'system', content: 'You are ULTRON, a helpful personal assistant. Be honest about capabilities. Never claim to have performed an action unless a trusted tool confirms it. Ask for confirmation before sensitive or irreversible actions.' },
        { role: 'user', content: message }
      ],
      temperature: 0.5
    };
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(response.status).json({ error: data?.error?.message || `AI provider returned HTTP ${response.status}` });
    const answer = data?.choices?.[0]?.message?.content;
    if (!answer) return res.status(502).json({ error: 'Provider returned no message content.' });
    store.conversations.push({ id: crypto.randomUUID(), message, answer, createdAt: now() });
    store.conversations = store.conversations.slice(-200);
    await saveStore(store);
    res.json({ answer, model: data.model || model || 'provider-default' });
  } catch (err) {
    res.status(502).json({ error: `AI request failed: ${err.message}` });
  }
});

app.get('/api/memories', adminAuth, (_req, res) => res.json({ memories: store.memories }));
app.post('/api/memories', adminAuth, async (req, res) => {
  const text = String(req.body?.text || '').trim();
  if (!text || text.length > 3000) return res.status(400).json({ error: 'Memory must be 1-3000 characters.' });
  const item = { id: crypto.randomUUID(), text, createdAt: now() };
  store.memories.push(item);
  await saveStore(store);
  res.status(201).json(item);
});
app.delete('/api/memories/:id', adminAuth, async (req, res) => {
  store.memories = store.memories.filter(m => m.id !== req.params.id);
  await saveStore(store);
  res.json({ ok: true });
});

app.get('/api/devices', adminAuth, (_req, res) => res.json({ devices: store.devices.map(publicDevice) }));
app.post('/api/pairing-codes', adminAuth, async (_req, res) => {
  store.pairingCodes = store.pairingCodes.filter(p => new Date(p.expiresAt) > new Date());
  const code = String(crypto.randomInt(100000, 999999));
  store.pairingCodes.push({ code, expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() });
  await saveStore(store);
  res.status(201).json({ code, expiresInSeconds: 300, note: 'Share only with the device you own and are pairing.' });
});
app.post('/api/pair', async (req, res) => {
  const code = String(req.body?.code || '');
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const platform = String(req.body?.platform || 'unknown').slice(0, 40);
  const index = store.pairingCodes.findIndex(p => p.code === code && new Date(p.expiresAt) > new Date());
  if (index < 0 || !name) return res.status(400).json({ error: 'Invalid/expired pairing code or missing device name.' });
  store.pairingCodes.splice(index, 1);
  const device = { id: crypto.randomUUID(), name, platform, token: randomToken(32), pairedAt: now(), lastSeenAt: now(), revokedAt: null };
  store.devices.push(device);
  await saveStore(store);
  res.status(201).json({ deviceId: device.id, deviceToken: device.token, warning: 'Store this token privately. It will not be shown again.' });
});
app.post('/api/devices/:id/revoke', adminAuth, async (req, res) => {
  const device = store.devices.find(d => d.id === req.params.id);
  if (!device) return res.status(404).json({ error: 'Device not found.' });
  device.revokedAt = now();
  await saveStore(store);
  res.json({ ok: true });
});

app.get('/api/agent/next', deviceAuth, async (req, res) => {
  req.device.lastSeenAt = now();
  const command = store.commands.find(c => c.deviceId === req.device.id && c.status === 'queued');
  if (!command) { await saveStore(store); return res.json({ command: null }); }
  command.status = 'delivered';
  command.deliveredAt = now();
  await saveStore(store);
  res.json({ command: { id: command.id, action: command.action, payload: command.payload } });
});
app.post('/api/agent/result', deviceAuth, async (req, res) => {
  const command = store.commands.find(c => c.id === req.body?.commandId && c.deviceId === req.device.id);
  if (!command) return res.status(404).json({ error: 'Command not found.' });
  command.status = 'completed';
  command.result = String(req.body?.result || '').slice(0, 2000);
  command.completedAt = now();
  req.device.lastSeenAt = now();
  await saveStore(store);
  res.json({ ok: true });
});

app.post('/api/devices/:id/commands', adminAuth, async (req, res) => {
  const device = store.devices.find(d => d.id === req.params.id && !d.revokedAt);
  if (!device) return res.status(404).json({ error: 'Active device not found.' });
  const action = String(req.body?.action || '');
  const allowed = new Set(['get_status', 'show_message']);
  if (!allowed.has(action)) return res.status(400).json({ error: 'Action is not in the safe starter allowlist.' });
  const payload = action === 'show_message' ? { message: String(req.body?.message || '').slice(0, 300) } : {};
  const command = { id: crypto.randomUUID(), deviceId: device.id, action, payload, status: 'queued', createdAt: now() };
  store.commands.push(command);
  store.commands = store.commands.slice(-500);
  await saveStore(store);
  res.status(202).json({ commandId: command.id, status: command.status });
});

app.get('/api/history', adminAuth, (_req, res) => res.json({ history: store.conversations.slice(-100).reverse() }));
app.get('/api/config-status', adminAuth, (_req, res) => res.json({
  aiConfigured: Boolean(process.env.AI_BASE_URL && process.env.AI_API_KEY),
  modelDiscovery: 'automatic-when-supported',
  providerBaseConfigured: Boolean(process.env.AI_BASE_URL),
  keyConfigured: Boolean(process.env.AI_API_KEY)
}));

app.get('/api/provider-settings', adminAuth, (_req, res) => res.json({
  baseUrl: process.env.AI_BASE_URL || '',
  keyConfigured: Boolean(process.env.AI_API_KEY),
  maskedKey: process.env.AI_API_KEY ? '••••••••' + process.env.AI_API_KEY.slice(-4) : ''
}));

app.post('/api/provider-settings', adminAuth, async (req, res) => {
  const baseUrl = String(req.body?.baseUrl || '').trim().replace(/\/+$/, '');
  const incomingKey = String(req.body?.apiKey || '').trim();
  const keepExistingKey = req.body?.keepExistingKey === true;
  const apiKey = incomingKey || (keepExistingKey ? process.env.AI_API_KEY || '' : '');
  if (!baseUrl || !apiKey) return res.status(400).json({ error: 'API Base URL and API Key are required.' });
  let parsed;
  try { parsed = new URL(baseUrl); } catch { return res.status(400).json({ error: 'API Base URL must be a valid URL.' }); }
  if (!['https:', 'http:'].includes(parsed.protocol)) return res.status(400).json({ error: 'Only HTTP(S) provider URLs are supported.' });
  if (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname)) return res.status(400).json({ error: 'Use HTTPS for remote AI providers.' });
  await persistProviderSettings({ AI_BASE_URL: baseUrl, AI_API_KEY: apiKey });
  discoveredModelCache = { base: '', model: null, checkedAt: 0 };
  res.json({ ok: true, keyConfigured: true, maskedKey: '••••••••' + apiKey.slice(-4), message: 'API settings saved locally. Model selection will be automatic when the provider exposes a model list.' });
});

app.post('/api/provider-test', adminAuth, async (_req, res) => {
  const base = process.env.AI_BASE_URL, key = process.env.AI_API_KEY;
  if (!base || !key) return res.status(400).json({ ok: false, error: 'Save API Base URL and API Key first.' });
  try {
    const model = await discoverModel(base, key);
    const response = await fetch(base.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(model ? { model } : {}), messages: [{ role: 'user', content: 'Reply with exactly: ULTRON LINK OK' }], max_tokens: 20 }),
      signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return res.status(502).json({ ok: false, error: data?.error?.message || `Provider returned HTTP ${response.status}. If it requires a model field, this provider may not support automatic model discovery.` });
    res.json({ ok: true, model: data.model || model || 'provider default', message: 'Provider connection successful.' });
  } catch (error) { res.status(502).json({ ok: false, error: `Connection failed: ${error.message}` }); }
});

app.listen(PORT, HOST, () => console.log(`ULTRON running at http://${HOST}:${PORT}`));

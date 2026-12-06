// Local test server for the API functions in ./api (not used in production).
//
//   node scripts/dev-server.mjs            -> http://127.0.0.1:3001/api/<name>
//
// Reads secrets from .env.local in the repo root (git-ignored). Only listens on
// 127.0.0.1, so nothing outside this computer can reach it.
//
// Login check: if FIRESTORE_SERVICE_ACCOUNT is not set in .env.local, the server
// skips the Firebase login check for requests it receives (local testing only).

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env.local');
const PORT = Number(process.env.PORT || 3001);

if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
} else {
  console.warn('No .env.local found in the repo root - copy .env.example to .env.local and add your keys.');
}

let localBypassSecret = '';
if (!process.env.FIRESTORE_SERVICE_ACCOUNT) {
  localBypassSecret = randomBytes(24).toString('hex');
  process.env.INTERNAL_PROXY_SECRET = localBypassSecret;
  console.log('FIRESTORE_SERVICE_ACCOUNT not set: login check is skipped on this local server.');
}

function withVercelHelpers(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (data) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
    return res;
  };
  res.send = (data) => { res.end(typeof data === 'string' ? data : JSON.stringify(data)); return res; };
  return res;
}

const server = http.createServer(async (req, res) => {
  withVercelHelpers(res);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const match = url.pathname.match(/^\/api\/([a-z0-9-]+)\/?$/i);
  if (!match || match[1].startsWith('_')) {
    return res.status(404).json({ error: 'Not found' });
  }
  const file = path.join(root, 'api', `${match[1]}.js`);
  if (!existsSync(file)) {
    return res.status(404).json({ error: 'Not found' });
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    req.body = raw && String(req.headers['content-type'] || '').includes('application/json') ? JSON.parse(raw) : raw;
  } catch {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  req.query = Object.fromEntries(url.searchParams);
  if (localBypassSecret) req.headers['x-internal-secret'] = localBypassSecret;

  const started = Date.now();
  try {
    const mod = await import(pathToFileURL(file).href);
    await mod.default(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Local server error', details: err?.message });
  } finally {
    console.log(`${req.method} ${url.pathname} -> ${res.statusCode} (${Date.now() - started} ms)`);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Local API running at http://127.0.0.1:${PORT}/api/`);
});

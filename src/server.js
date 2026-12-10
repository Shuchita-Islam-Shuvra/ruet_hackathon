// HTTP layer: GET /health and POST /decide, plus the documentation pages.
// No framework, no dependencies.

import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { ApiError, parseEvent } from './validate.js';
import { SessionStore } from './session.js';
import { compileRuleset } from './rules/compile.js';
import { DOCS } from './docs.js';

function send(res, status, text, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export function createServer({ compile = compileRuleset } = {}) {
  const store = new SessionStore(compile);
  const server = http.createServer(async (req, res) => {
    const path = req.url.split('?')[0].replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
    try {
      if (path === '/health' || path === '/') return send(res, 200, '{"status":"ok"}');
      if (path !== '/decide') {
        const page = req.method === 'GET' && DOCS.get(path);
        return page ? send(res, 200, page.text, page.type) : send(res, 404, '{"error":"NOT_FOUND"}');
      }
      if (req.method !== 'POST') return send(res, 405, '{"error":"METHOD_NOT_ALLOWED"}');
      const { status, text } = await store.submit(parseEvent(await readBody(req)));
      return send(res, status, text);
    } catch (err) {
      if (err instanceof ApiError) return send(res, err.status, JSON.stringify({ error: err.code }));
      console.error('unexpected error', err);
      return res.headersSent ? res.end() : send(res, 500, '{"error":"INTERNAL"}');
    }
  });
  // Longer than a proxy's idle time, so a reused connection is never cut mid-request.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.on('uncaughtException', (err) => console.error('uncaught', err));
  process.on('unhandledRejection', (err) => console.error('unhandled', err));

  const port = Number(process.env.PORT) || 8080;
  createServer().listen(port, '0.0.0.0', () => console.log(`Night Watch is listening on ${port}`));

  // Free hosts put an idle service to sleep. Calling our own public URL keeps it awake.
  const self = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
  if (self) setInterval(() => fetch(new URL('/health', self)).catch(() => {}), 5 * 60_000);
}

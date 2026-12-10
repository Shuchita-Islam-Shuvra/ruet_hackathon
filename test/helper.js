// Shared by fields.test.js and response.test.js: a running service and the
// example events of fixtures/fields.json.

import { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from '../src/server.js';

export const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const { events } = fixture('fields.json');

/** Starts the service for this test file; returns post(). A string body is sent as it is. */
export function serve() {
  let server;
  before(async () => {
    server = createServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
  });
  after(() => { server.closeAllConnections(); server.close(); });
  return async (event) => {
    const began = performance.now();
    const body = typeof event === 'string' ? event : JSON.stringify(event);
    const res = await fetch(`http://127.0.0.1:${server.address().port}/decide`, { method: 'POST', body });
    const type = res.headers.get('content-type');
    return { status: res.status, type, body: await res.json(), ms: performance.now() - began };
  };
}

/** A copy of the event with one field changed; undefined takes the key away. */
export function change(event, path, value) {
  const copy = structuredClone(event);
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((o, k) => o[k], copy);
  assert.ok(Object.hasOwn(parent, last), `the example ${event.type} has no ${path}`);
  if (value === undefined) delete parent[last];
  else parent[last] = value;
  return copy;
}

let nights = 0;
export const newNight = () => `N-${++nights}`;

/** The example event of a type, put at a place of a night. */
export function place(type, session_id, seq, minute = seq) {
  const ts = `${new Date(Date.UTC(2026, 11, 10, 22, minute)).toISOString().slice(0, 19)}+06:00`;
  return { ...structuredClone(events[type]), session_id, seq, ts, received_at: ts };
}

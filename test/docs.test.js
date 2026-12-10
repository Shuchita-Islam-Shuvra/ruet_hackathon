import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';
import { EVENT_TYPES, parseEvent } from '../src/validate.js';
import { ANSWERS, EXAMPLES, OPENAPI } from '../src/docs.js';

let server;
let base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const { schemas } = OPENAPI.components;
const follow = (s) => (s?.$ref ? schemas[s.$ref.split('/').pop()] : s);

test('the documentation pages are served', async () => {
  const spec = await fetch(`${base}/openapi.json`);
  assert.equal(spec.status, 200);
  assert.deepEqual(await spec.json(), JSON.parse(JSON.stringify(OPENAPI)));
  const page = await fetch(`${base}/docs`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(await page.text(), /SwaggerUIBundle/);
  assert.equal((await fetch(`${base}/docs`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('every $ref of the document exists', () => {
  for (const [, name] of JSON.stringify(OPENAPI).matchAll(/"#\/components\/schemas\/([^"]+)"/g)) {
    assert.ok(Object.hasOwn(schemas, name), name);
  }
});

test('the documented fields are the validated fields', () => {
  const envelope = ['session_id', 'seq', 'type', 'ts', 'received_at'];
  const compare = (fields, schema, where, extra = []) => {
    const s = follow(schema);
    assert.deepEqual(Object.keys(s.properties).sort(), [...extra, ...Object.keys(fields)].sort(), where);
    const required = Object.keys(fields).filter((k) => !fields[k].optional);
    assert.deepEqual([...s.required].sort(), [...extra, ...required].sort(), `${where} required`);
    for (const [name, spec] of Object.entries(fields)) {
      const at = `${where}.${name}`;
      const prop = follow(s.properties[name]);
      if (spec.fields) { compare(spec.fields, prop, at); continue; }
      if (spec.list) { compare(spec.list, prop.items, at); continue; }
      const check = typeof spec === 'function' ? spec : spec.check;
      for (const value of prop.enum ?? []) assert.ok(check(value), `${at}: ${value}`);
      if (prop.minimum !== undefined) {
        assert.ok(check(prop.minimum), `${at} minimum`);
        assert.ok(!check(prop.minimum - 1), `${at} below minimum`);
      }
    }
  };
  assert.deepEqual(Object.keys(schemas.Event.discriminator.mapping).sort(), Object.keys(EVENT_TYPES).sort());
  for (const [type, fields] of Object.entries(EVENT_TYPES)) compare(fields, schemas[type], type, envelope);
});

test('the example night shows every event type and answers as documented', async () => {
  const events = Object.values(EXAMPLES);
  assert.deepEqual([...new Set(events.map((e) => e.value.type))].sort(), Object.keys(EVENT_TYPES).sort());
  for (const { summary, value } of events) {
    parseEvent(JSON.stringify(value));
    const res = await fetch(`${base}/decide`, { method: 'POST', body: JSON.stringify(value) });
    const body = await res.json();
    assert.equal(res.status, 200, summary);
    const said = summary.slice(summary.indexOf('(') + 1, -1);
    assert.equal(body.decision, said.split(/[ ,]/)[0], summary);
    const balance = /balance (\d+)/.exec(said);
    if (balance) assert.equal(body.balance_after, Number(balance[1]), summary);
    const rule = /by (R-\w+)/.exec(said);
    assert.deepEqual(body.matched_rules, rule ? [rule[1]] : [], summary);
    if (said.includes('ACCOUNT_FROZEN')) assert.deepEqual(body.reason_codes, ['ACCOUNT_FROZEN']);
    if (ANSWERS[value.seq]) assert.deepEqual(body, ANSWERS[value.seq], summary);
  }
});

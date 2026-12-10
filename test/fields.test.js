// One test per field of every event type, over HTTP. The cases are in
// fixtures/fields.json; they are written from the statement, not from validate.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_TYPES } from '../src/validate.js';
import { change, fixture, newNight, place, serve } from './helper.js';

const { groups, events, fields, effects } = fixture('fields.json');
const typesOf = (name) => groups[name] ?? [name];
const post = serve();

async function start(rules = []) {
  const session = newNight();
  const event = place('SESSION_START', session, 1);
  event.config.rules.rules = rules.map((text, i) => ({ id: `R${i + 1}`, priority: i, enabled: true, text }));
  assert.equal((await post(event)).status, 200, 'the night starts');
  return session;
}

for (const f of fields) {
  for (const type of typesOf(f.in)) {
    test(`field ${type}.${f.field}`, async () => {
      const opens = type === 'SESSION_START';
      const session = opens ? null : await start();
      let seq = opens ? 1 : 2;
      const fresh = () => place(type, session ?? newNight(), seq);

      const refused = async (value, error) => {
        const { status, body } = await post(change(fresh(), f.field, value));
        assert.deepEqual([status, body], [400, { error }], `${f.field} = ${JSON.stringify(value)}`);
      };
      const accepted = async (event, label) => {
        const { status, body } = await post(event);
        assert.equal(status, 200, `${label}: ${JSON.stringify(body)}`);
        if (!opens) seq += 1;
      };

      for (const value of f.invalid) await refused(value, 'INVALID_FIELD');
      for (const value of f.unknown_account ?? []) await refused(value, 'UNKNOWN_ACCOUNT');
      if (!f.optional) await refused(undefined, 'MISSING_FIELD');
      if (!f.optional && !f.nullable) await refused(null, 'MISSING_FIELD');

      // None of the refused events took the seq, so the unchanged one is still welcome.
      await accepted(fresh(), 'unchanged');
      const fine = [...f.valid, ...(f.optional ? [undefined, null] : []), ...(f.nullable ? [null] : [])];
      for (const value of fine) await accepted(change(fresh(), f.field, value), `${f.field} = ${JSON.stringify(value)}`);
    });
  }
}

for (const e of effects) {
  test(`effect ${e.in}.${e.field}${e.then ? ` on the next ${e.then}` : ''}`, async () => {
    for (const [value, decision, matched] of [[e.hit, 'HOLD', ['R1']], [e.miss, 'APPROVE', []]]) {
      const session = await start([e.rule]);
      let seq = 2;
      if (e.first) assert.equal((await post(place(e.first, session, seq++))).body.decision, 'APPROVE', 'before');
      let event = place(e.in, session, seq++);
      for (const [path, v] of Object.entries(e.with ?? {})) event = change(event, path, v);
      let answer = await post(change(event, e.field, value));
      if (e.then) {
        assert.deepEqual([answer.status, answer.body.decision], [200, 'ACK']);
        answer = await post(place(e.then, session, seq));
      }
      const label = `${e.field} = ${JSON.stringify(value)}: ${JSON.stringify(answer.body)}`;
      assert.deepEqual([answer.status, answer.body.decision, answer.body.matched_rules], [200, decision, matched], label);
    }
  });
}

test('every field of every event type has a test', () => {
  const tested = new Set(fields.flatMap((f) => typesOf(f.in).map((type) => `${type}.${f.field}`)));
  const walk = (specs, prefix) => Object.entries(specs).flatMap(([name, spec]) => {
    const path = `${prefix}.${name}`;
    if (spec.fields) return [path, ...walk(spec.fields, path)];
    if (spec.list) return [path, ...walk(spec.list, `${path}.0`)];
    return [path];
  });
  const all = Object.entries(EVENT_TYPES).flatMap(([type, specs]) => walk(specs, type));
  assert.deepEqual(all.filter((path) => !tested.has(path)), []);
  assert.deepEqual(Object.keys(events).sort(), Object.keys(EVENT_TYPES).sort());
});

// The session configuration at work, the statement's example event, the
// response schema and the bank mechanics (Problem Statement 7.7, 7.8, 8 and 10), over HTTP. The nights and
// their exact answers are in fixtures/response.json.

import test from 'node:test';
import assert from 'node:assert/strict';
import { change, fixture, newNight, place, serve } from './helper.js';

const { example_7_8: example, nights } = fixture('response.json');
const post = serve();

const ACK = { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
const FAMILIES = ['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION'];
const SYSTEM = ['NONE', 'ACCOUNT_FROZEN', 'INSUFFICIENT_FUNDS', 'HOLD_CAPACITY_EXCEEDED'];
const MONEY = ['SALARY_CREDIT', 'REMITTANCE_IN', 'TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

/** The general structure of 8.1 and the field rules of 8.2, for any accepted event. */
function checkShape(event, { status, type, body }) {
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(type, /^application\/json/);
  if (!MONEY.includes(event.type)) return assert.deepEqual(body, ACK);

  assert.deepEqual(Object.keys(body), [
    'decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after', 'facts', 'explanation',
  ]);
  assert.ok(['APPROVE', 'HOLD', 'DECLINE'].includes(body.decision), body.decision);
  assert.ok(body.reason_codes.length > 0);
  const system = body.reason_codes.length === 1 && SYSTEM.includes(body.reason_codes[0]);
  assert.ok(system || body.reason_codes.every((c) => FAMILIES.includes(c)), `${body.reason_codes}`);
  assert.ok(Array.isArray(body.matched_rules) && body.matched_rules.every((id) => typeof id === 'string'));
  if (body.actions.length) assert.deepEqual(body.actions, [{ type: 'FREEZE', account_id: event.account_id }]);
  else assert.deepEqual(body.actions, []);
  assert.ok(Number.isInteger(body.balance_after));
  assert.ok(body.facts !== null && typeof body.facts === 'object' && !Array.isArray(body.facts));
  assert.ok(!Object.keys(body.facts).some((name) => name.startsWith('event.')), 'event fields are not echoed');
  assert.ok(typeof body.explanation === 'string' && body.explanation.length > 0);
  return undefined;
}

const set = (event, changes = {}) => Object.entries(changes).reduce((e, [path, v]) => change(e, path, v), event);

async function start(config = {}, rules = []) {
  const session = newNight();
  let event = place('SESSION_START', session, 1);
  event.config = set(event.config, config);
  event = change(event, 'config.rules.rules', rules);
  checkShape(event, await post(event));
  return session;
}

for (const night of nights) {
  test(night.name, async () => {
    const session = await start(night.config, night.rules);
    let seq = 1;
    for (const step of night.steps) {
      seq += 1;
      if (step.lost) continue;
      const event = set(place(step.send, session, seq, step.minute), step.set);
      const answer = await post(event);
      checkShape(event, answer);
      for (const [name, value] of Object.entries(step.expect ?? {})) {
        assert.deepEqual(answer.body[name], value, `seq ${seq} ${step.send}: ${name}`);
      }
    }
  });
}

test('7.8 the example event of the statement, word for word', async () => {
  checkShape(example.start, await post(example.start));
  const answer = await post(example.event);
  checkShape(example.event, answer);
  const { explanation, ...graded } = answer.body;
  assert.deepEqual(graded, example.expect);
  assert.match(explanation, /R-SCAM/);
});

test('7.7 gap_timeout_ms is how long a missing event is waited for', async () => {
  for (const gap of [200, 700]) {
    const session = await start({ gap_timeout_ms: gap });
    const answer = await post(place('BILL_PAY', session, 3)); // seq 2 never came
    assert.equal(answer.body.balance_after, 998500);
    assert.ok(answer.ms >= gap - 20 && answer.ms < gap + 450, `waited ${answer.ms} ms for a gap of ${gap} ms`);
  }
});

test('7.7 night_start and night_end only describe the night, an event outside is answered as usual', async () => {
  const session = await start({ night_start: '2026-12-10T23:00:00+06:00', night_end: '2026-12-10T23:30:00+06:00' });
  for (const [seq, minute] of [[2, 5], [3, 300]]) {
    assert.equal((await post(place('BILL_PAY', session, seq, minute))).body.decision, 'APPROVE');
  }
});

test('8.1 an event that cannot be accepted gets its status and only {"error": code}', async () => {
  const session = await start();
  const bill = place('BILL_PAY', session, 2);
  const refused = async (event, status, error) => {
    const answer = await post(event);
    assert.deepEqual([answer.status, answer.body], [status, { error }]);
    assert.match(answer.type, /^application\/json/);
  };
  await refused('{"session_id":', 400, 'MALFORMED_JSON');
  await refused('[]', 400, 'MALFORMED_JSON');
  await refused(change(bill, 'amount', undefined), 400, 'MISSING_FIELD');
  await refused(change(bill, 'amount', 0), 400, 'INVALID_FIELD');
  await refused(change(bill, 'type', 'LOTTERY'), 400, 'UNKNOWN_TYPE');
  await refused(change(bill, 'session_id', 'NOBODY'), 400, 'UNKNOWN_SESSION');
  await refused(change(bill, 'account_id', 'A-999'), 400, 'UNKNOWN_ACCOUNT');

  assert.equal((await post(bill)).body.balance_after, 998500); // none of them took seq 2 or any money
  await refused(change(bill, 'amount', 1501), 409, 'PAYLOAD_MISMATCH');
  assert.equal((await post(place('BILL_PAY', session, 4))).body.balance_after, 997000); // seq 3 is given up
  await refused(place('BILL_PAY', session, 3), 409, 'STALE_SEQ');
});

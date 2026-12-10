import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from '../src/server.js';

let server;
let base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function raw(body) {
  const t = performance.now();
  const res = await fetch(`${base}/decide`, { method: 'POST', body });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text), ms: performance.now() - t };
}
const post = (event) => raw(JSON.stringify(event));

const ACK = { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] };
const who = (n) => ({
  id: `C-${n}`, segment: 'GENERAL', age_band: '26-35', account_age_days: 900, last_active_days: 2, avg_monthly_out: 20000, home_geo: 'Dhaka',
});
let count = 0;

/** A small driver for one night. */
async function open(rules = [], { capacity = 5, accounts = { 1: 100000, 2: 1000 } } = {}) {
  const session = `T-${++count}`;
  let seq = 0;
  const at = (minute) => {
    const d = new Date(Date.parse('2026-12-10T22:00:00Z') + minute * 60000).toISOString();
    return `${d.slice(0, 19)}+06:00`;
  };
  const make = (type, fields = {}, s = ++seq, minute = s) => ({ session_id: session, seq: s, type, ts: at(minute), received_at: at(minute), ...fields });
  const ruleset = (list) => ({
    version: 'v', default: { decision: 'APPROVE', reason: 'NONE' },
    rules: list.map((text, i) => ({ id: `R${i + 1}`, priority: i, enabled: true, text })),
  });
  const transfer = (amount, over = {}, ...at2) => make('TRANSFER', {
    customer: who(1), account_id: 'A-1', amount, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka', memo: null,
    counterparty: { account_id: 'X-9', bank: 'B', name: 'N', first_seen: null }, ...over,
  }, ...at2);
  const start = make('SESSION_START', {
    config: {
      night_start: at(0), night_end: at(400), hold_capacity_per_hour: capacity, gap_timeout_ms: 1500,
      accounts: Object.entries(accounts).map(([n, balance]) => ({ account_id: `A-${n}`, customer_id: `C-${n}`, balance })),
      rules: ruleset(rules),
    },
  });
  assert.deepEqual((await post(start)).body, ACK);
  return { session, make, transfer, ruleset, start };
}

test('health', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('Night 0 gives exactly the published answers', async () => {
  const night = JSON.parse(fs.readFileSync(new URL('./fixtures/night_0.json', import.meta.url)));
  const answers = await Promise.all(night.deliveries.map(async (d, i) => {
    await sleep(i === 0 ? 0 : 100 + (d.event.seq % 2) * 30); // everything after the start, shuffled
    return post(d.event);
  }));
  night.deliveries.forEach((d, i) => {
    assert.equal(answers[i].status, d.status);
    assert.deepEqual(answers[i].body, d.body);
  });
});

test('duplicates repeat the first answer, also after a rules update', async () => {
  const n = await open();
  const pay = n.transfer(5000);
  const first = await post(pay);
  assert.equal(first.body.decision, 'APPROVE');
  await post(n.make('RULES_UPDATE', { rules: n.ruleset(['If the amount is 1 or more, decline it as mule activity and don\'t check any further rules.']) }));
  const again = await Promise.all([post(pay), post({ ...pay, extra: 'ignored' }),
    post({ ...pay, received_at: '2026-12-10T23:59:59+06:00' })]); // only received_at may differ
  for (const a of again) assert.equal(a.text, first.text);
  assert.deepEqual((await post({ ...pay, amount: 5001 })).body, { error: 'PAYLOAD_MISMATCH' });
  const next = await post(n.transfer(10));
  assert.equal(next.body.decision, 'DECLINE');
  assert.equal(next.body.balance_after, 95000); // charged once
  assert.deepEqual((await post(n.start)).body, ACK);
});

test('duplicates that arrive while the event still waits get one answer', async () => {
  const n = await open();
  const a = n.transfer(100);
  const b = n.transfer(200);
  const early = [post(b), post(b), post({ ...b, received_at: '2026-12-10T23:59:59+06:00' })];
  await sleep(50);
  assert.equal((await post({ ...b, amount: 201 })).status, 409);
  assert.equal((await post(a)).body.balance_after, 99900);
  for (const r of await Promise.all(early)) assert.equal(r.body.balance_after, 99700);
});

test('a lost event is given up after the gap timeout and is stale later', async () => {
  const n = await open();
  const lost = n.transfer(100);
  const alsoLost = n.transfer(100);
  const r = await post(n.transfer(300));
  assert.equal(r.body.balance_after, 99700);
  assert.ok(r.ms >= 1480 && r.ms < 2200, `${r.ms} ms`);
  for (const e of [lost, alsoLost]) {
    const late = await post(e);
    assert.equal(late.status, 409);
    assert.deepEqual(late.body, { error: 'STALE_SEQ' });
  }
});

test('an invalid event does not take its turn', async () => {
  const n = await open();
  const good = n.transfer(100);
  assert.deepEqual((await post({ ...good, amount: -5 })).body, { error: 'INVALID_FIELD' });
  assert.equal((await post(good)).body.balance_after, 99900);
});

test('rush hour: 30 shuffled withdrawals never overdraw', async () => {
  const n = await open([], { accounts: { 1: 1000, 2: 0 } });
  const events = Array.from({ length: 30 }, () => n.transfer(100));
  const answers = new Map();
  await Promise.all(events.toSorted(() => Math.random() - 0.5).map(async (e) => {
    await sleep(Math.random() * 100);
    answers.set(e.seq, (await post(e)).body);
  }));
  events.forEach((e, i) => {
    const a = answers.get(e.seq);
    assert.equal(a.decision, i < 10 ? 'APPROVE' : 'DECLINE');
    assert.equal(a.balance_after, Math.max(0, 1000 - 100 * (i + 1)));
    if (i >= 10) assert.deepEqual(a.reason_codes, ['INSUFFICIENT_FUNDS']);
  });
});

test('holds, capacity, verdicts and internal transfers move the right money', async () => {
  const n = await open(['If the amount is 1000 Taka or more, hold it as mule activity and keep checking the rest.'], { capacity: 2 });
  const inside = { rail: 'INTERNAL', counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'N', first_seen: null } };
  const h1 = n.transfer(10000, inside);
  const h2 = n.transfer(20000);
  assert.equal((await post(h1)).body.balance_after, 90000);
  assert.equal((await post(h2)).body.decision, 'HOLD');
  const over = (await post(n.transfer(5000))).body;
  assert.equal(over.decision, 'APPROVE');
  assert.deepEqual(over.reason_codes, ['HOLD_CAPACITY_EXCEEDED']);
  assert.deepEqual(over.matched_rules, ['R1']);
  assert.equal(over.balance_after, 65000);

  const credit = (c, amount) => n.make('SALARY_CREDIT', { customer: who(c), account_id: `A-${c}`, amount, source: 'Co' });
  assert.equal((await post(credit(2, 1))).body.balance_after, 1001); // a held transfer is not credited yet
  await post(n.make('ANALYST_VERDICT', { ref_seq: h1.seq, verdict: 'LEGIT' }));
  await post(n.make('ANALYST_VERDICT', { ref_seq: h1.seq, verdict: 'FRAUD' })); // already resolved
  assert.equal((await post(credit(2, 1))).body.balance_after, 11002);
  await post(n.make('ANALYST_VERDICT', { ref_seq: h2.seq, verdict: 'FRAUD' }));
  await post(n.make('ANALYST_VERDICT', { ref_seq: h2.seq, verdict: 'FRAUD' }));
  assert.equal((await post(credit(1, 1))).body.balance_after, 85001);
  // Capacity does not come back within the hour, but the next hour has its own.
  assert.equal((await post(n.transfer(1000))).body.decision, 'APPROVE');
  assert.equal((await post(n.transfer(1000, {}, undefined, 70))).body.decision, 'HOLD');
});

test('freeze, confirmed fraud and facts', async () => {
  const n = await open([
    'If the bank\'s analysts have confirmed this payee as a fraudster, decline it as mule activity, freeze the account, and don\'t check any further rules.',
    'If the same card made 3 or more card payments in the 5 minutes before this one, hold it as card testing and keep checking the rest.',
  ]);
  const first = n.transfer(100);
  assert.deepEqual((await post(first)).body.facts, { 'counterparty.confirmed_fraud': false, 'f.card_cnt_5m': null });
  await post(n.make('ANALYST_VERDICT', { ref_seq: first.seq, verdict: 'FRAUD' }));
  const caught = (await post(n.transfer(100))).body;
  assert.equal(caught.decision, 'DECLINE');
  assert.deepEqual(caught.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);
  const frozen = (await post(n.transfer(1))).body;
  assert.deepEqual([frozen.decision, frozen.reason_codes, frozen.matched_rules, frozen.actions], ['DECLINE', ['ACCOUNT_FROZEN'], [], []]);
  const into = await post(n.make('REMITTANCE_IN', { customer: who(1), account_id: 'A-1', amount: 5, source_country: 'MY' }));
  assert.equal(into.body.balance_after, 99905);
});

test('validation', async () => {
  const n = await open();
  const ok = n.transfer(100);
  const without = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
  const cases = [
    ['MALFORMED_JSON', '{"a":'], ['MALFORMED_JSON', '[1]'], ['MALFORMED_JSON', '"x"'], ['MALFORMED_JSON', 'null'], ['MALFORMED_JSON', ''],
    ['MISSING_FIELD', without(ok, 'amount')], ['MISSING_FIELD', { ...ok, amount: null }], ['MISSING_FIELD', without(ok, 'seq')],
    ['MISSING_FIELD', without(ok, 'type')], ['MISSING_FIELD', without(ok, 'received_at')],
    ['MISSING_FIELD', { ...ok, customer: without(ok.customer, 'home_geo') }],
    ['MISSING_FIELD', { ...ok, counterparty: without(ok.counterparty, 'first_seen') }],
    ['INVALID_FIELD', { ...ok, amount: 0 }], ['INVALID_FIELD', { ...ok, amount: 1.5 }], ['INVALID_FIELD', { ...ok, amount: '100' }],
    ['INVALID_FIELD', { ...ok, amount: true }], ['INVALID_FIELD', { ...ok, rail: 'SWIFT' }], ['INVALID_FIELD', { ...ok, rail: 'npsb' }],
    ['INVALID_FIELD', { ...ok, ts: '2026-12-10 23:00:00' }], ['INVALID_FIELD', { ...ok, ts: '2026-02-30T23:00:00+06:00' }],
    ['INVALID_FIELD', { ...ok, ts: '2026-12-10T23:00:00Z' }], ['INVALID_FIELD', { ...ok, seq: '2' }], ['INVALID_FIELD', { ...ok, seq: 0 }],
    ['INVALID_FIELD', { ...ok, customer: { ...ok.customer, segment: 'VIP' } }], ['INVALID_FIELD', { ...ok, customer: 'C-1' }],
    ['INVALID_FIELD', { ...ok, counterparty: { ...ok.counterparty, first_seen: 'yesterday' } }], ['INVALID_FIELD', { ...ok, memo: 5 }],
    ['UNKNOWN_TYPE', { ...ok, type: 'CRYPTO' }], ['UNKNOWN_SESSION', { ...ok, session_id: 'nope' }],
    ['UNKNOWN_ACCOUNT', { ...ok, account_id: 'A-77' }],
    ['UNKNOWN_ACCOUNT', { ...ok, rail: 'INTERNAL' }],
  ];
  for (const [code, body] of cases) {
    const r = await raw(typeof body === 'string' ? body : JSON.stringify(body));
    assert.equal(r.status, 400, `${code} ${JSON.stringify(body).slice(0, 200)}`);
    assert.deepEqual(r.body, { error: code });
  }
  assert.equal((await post(without(ok, 'memo'))).body.balance_after, 99900);
});

test('undocumented fields never become facts', async () => {
  const n = await open(['If the payment was made in the customer\'s home city, hold it as card testing and keep checking the rest.']);
  const r = await post(n.make('CARD_TXN', {
    customer: who(1), account_id: 'A-1', amount: 5, card_id: 'K', merchant: { id: 'M', category: 'GROCERY', country: 'BD' }, entry_mode: 'POS', geo: 'Dhaka',
  }));
  assert.equal(r.body.decision, 'APPROVE');
  assert.deepEqual(r.body.facts, { 'txn.geo_is_home': null });
});

test('one unreadable rule does not cost the others', async () => {
  const n = await open();
  const update = n.make('RULES_UPDATE', {
    rules: n.ruleset(['Lorem ipsum.', 'If the amount is 5000 or more, hold it as mule activity and keep checking the rest.']),
  });
  assert.deepEqual((await post(update)).body, ACK);
  assert.deepEqual((await post(n.transfer(5000))).body.matched_rules, ['R2']);
  // A clear outcome with a condition nobody can place: a missing fact, so it never matches.
  const vague = n.make('RULES_UPDATE', { rules: n.ruleset(['If the stars look odd tonight, decline it as mule activity and don\'t check any further rules.']) });
  assert.deepEqual((await post(vague)).body, ACK);
  assert.equal((await post(n.transfer(10))).body.decision, 'APPROVE');
});

test('a ruleset that cannot be read answers 422 and the night goes on', async () => {
  const n = await open(['If the amount is 5000 or more, hold it as mule activity and keep checking the rest.']);
  const bad = n.make('RULES_UPDATE', { rules: n.ruleset(['Lorem ipsum.']) });
  for (let i = 0; i < 2; i++) {
    const r = await post(bad);
    assert.equal(r.status, 422);
    assert.deepEqual(r.body, { error: 'COMPILATION_FAILED' });
  }
  assert.deepEqual((await post(n.transfer(5000))).body.matched_rules, ['R1']); // the old rules stay
});

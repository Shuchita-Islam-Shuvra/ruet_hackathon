import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRule } from '../src/rules/parse.js';
import { compare, holds, runRules, byCodePoint } from '../src/rules/evaluate.js';
import { compileRuleset } from '../src/rules/compile.js';
import { canon, show, showThen } from './notation.js';
import { CORPUS as A } from './corpus.js';
import { CORPUS as B } from './corpus2.js';
import { CORPUS as C } from './corpus3.js';
import { CORPUS as D } from './corpus4.js';
import { CORPUS as E } from './corpus5.js';

test('every spoken rule of the corpus means what it should', async (t) => {
  for (const { text, when, then } of [...A, ...B, ...C, ...D, ...E]) {
    await t.test(text.slice(0, 80), () => {
      const r = parseRule(text);
      assert.ok(r, 'not understood');
      assert.equal(canon(show(r.when)), canon(when));
      assert.equal(showThen(r), then);
    });
  }
});

test('operators are strict about types and missing facts', () => {
  assert.equal(compare('eq', true, 1), false);
  assert.equal(compare('neq', true, 1), false);
  assert.equal(compare('neq', null, 'x'), false);
  assert.equal(compare('not_in', null, ['x']), false);
  assert.equal(compare('in', 'x', []), false);
  assert.equal(compare('not_in', 'x', []), true);
  assert.equal(compare('not_in', 7, ['7']), true);
  assert.equal(compare('gte', '5', 3), false);
  assert.equal(compare('is_missing', null), true);
  assert.equal(compare('is_missing', ''), false);
  assert.equal(compare('contains_any', 'CAFE\u0301 bill', ['café']), true);
  assert.equal(compare('contains_any', 'abc', ['']), true);
  assert.equal(compare('contains_any', 5, ['5']), false);
  assert.equal(holds({ not: { fact: 'x', op: 'neq', value: 1 } }, () => null), true);
  assert.equal(holds({ all: [] }, () => null), true);
  assert.equal(holds({ any: [] }, () => null), false);
});

test('rules run by priority, then id by code point; disabled rules are skipped', () => {
  const say = (d) => `If the amount is 1 or more, ${d} it as mule activity and keep checking the rest.`;
  const set = compileRuleset({
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [
      { id: 'b', priority: 5, enabled: true, text: say('hold') },
      { id: 'B', priority: 5, enabled: true, text: say('approve') },
      { id: 'a', priority: 9, enabled: true, text: say('hold') },
      { id: 'off', priority: 1, enabled: false, text: 'If the balance is 5 or more, decline it as card testing and don\'t check any further rules.' },
    ],
  });
  assert.deepEqual(set.rules.map((r) => r.id), ['B', 'b', 'a']);
  assert.deepEqual(set.facts, ['event.amount']);
  assert.ok(byCodePoint('\uFFFD', '\u{1F600}') < 0);
  const r = runRules(set, () => 10);
  assert.equal(r.decision, 'HOLD');
  assert.deepEqual(r.reasons, ['MULE_ACTIVITY']);
  assert.deepEqual(r.matched, ['B', 'b', 'a']);
});

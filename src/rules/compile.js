// Turns a spoken ruleset into one the engine can run.
//
// The hand-written parser reads every text first. It also says whether it could
// place every phrase. Only texts it is not sure about go to the optional AI
// model (see llm.js); without a key the parser's best reading is used.

import { parseRule } from './parse.js';
import { byCodePoint, factNames } from './evaluate.js';
import { llmEnabled, translate } from './llm.js';

function assemble(ruleset, readings) {
  const rules = readings
    .map(({ rule, read }) => ({ id: rule.id, priority: rule.priority, when: read.when, then: read.then, stop: read.stop }))
    .sort((a, b) => a.priority - b.priority || byCodePoint(a.id, b.id));
  const facts = new Set();
  for (const r of rules) factNames(r.when, facts);
  return { default: ruleset.default, rules, facts: [...facts] };
}

function safeParse(text) {
  try {
    return parseRule(text);
  } catch (err) {
    console.error('parser error', err);
    return null;
  }
}

/**
 * @returns the compiled ruleset, or null if none of its rules can be read;
 *   a promise of one of these when the AI fallback has to be asked.
 */
export function compileRuleset(ruleset) {
  const enabled = (ruleset.rules ?? []).filter((r) => r.enabled !== false);
  const readings = enabled.map((rule) => ({ rule, read: safeParse(rule.text) }));
  // One unreadable rule must not cost the others: it is left out.
  const finish = () => {
    const read = readings.filter((r) => r.read);
    return read.length || !readings.length ? assemble(ruleset, read) : null;
  };

  const unsure = readings.filter((r) => !r.read?.sure);
  for (const { rule, read } of unsure) {
    console.warn(JSON.stringify({ unsure: rule.id, text: rule.text, read }));
  }
  if (!unsure.length || !llmEnabled()) return finish();
  return Promise.all(unsure.map(async (r) => { r.read = (await translate(r.rule.text)) ?? r.read; })).then(finish);
}

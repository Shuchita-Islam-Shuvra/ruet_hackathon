import { parseRule, explain } from '../src/rules/parse.js';
import { show, showThen, canon } from '../test/notation.js';
const { CORPUS } = await import(process.argv[2] ?? '../test/corpus.js');
let bad = 0, unsure = 0;
for (const { text, when, then } of CORPUS) {
  let r, got, err;
  try { r = parseRule(text); got = r ? show(r.when) : 'null'; } catch (e) { err = e; }
  const ok = !err && r && canon(got) === canon(when) && showThen(r) === then;
  if (ok && r.sure) continue;
  if (ok) { unsure++; console.log('~ unsure:', text, '\n    ', got, '\n     ', explain(text).marked); continue; }
  bad++;
  console.log('X', text, '\n   want', when, '|', then, '\n   got ', err?.stack ?? got, '|', r && showThen(r), r?.sure, '\n   ', explain(text).normal, '\n   ', explain(text).marked);
}
console.log({ total: CORPUS.length, bad, unsure });

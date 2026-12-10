// The three ways to read a rule: the parser, then an AI API, then a local model.
// Small fake model servers stand in for the real ones.
import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { compileRuleset } from '../src/rules/compile.js';

const servers = [];
async function fakeModel(reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    if (reply === 'hang') return;
    if (reply === 'down') { res.writeHead(500).end(); return; }
    res.end(JSON.stringify({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { url: `http://127.0.0.1:${server.address().port}/v1`, seen };
}
const use = (api, local) => {
  if (api) Object.assign(process.env, { LLM_API_KEY: 'test-key', LLM_BASE_URL: api.url });
  if (local) process.env.LOCAL_LLM_URL = local.url;
  process.env.LLM_TIMEOUT_MS = '300';
};
const VARS = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'LOCAL_LLM_URL', 'LOCAL_LLM_MODEL', 'LLM_TIMEOUT_MS'];
for (const v of VARS) delete process.env[v];
afterEach(() => { for (const v of VARS) delete process.env[v]; });
after(() => servers.forEach((s) => { s.closeAllConnections(); s.close(); }));

const rule = (value) => ({
  when: { fact: 'event.amount', op: 'gte', value }, then: { decision: 'HOLD', reason: 'MULE_ACTIVITY', freeze: false }, stop: false,
});
let n = 0;
const ruleset = (text) => ({ default: { decision: 'APPROVE', reason: 'NONE' }, rules: [{ id: 'R', priority: 1, enabled: true, text }] });
const odd = () => ruleset(`If the stars look odd for the ${++n}th time, hold it as mule activity and keep checking the rest.`);
const amount = async (set) => (await compileRuleset(set)).rules[0].when.value;

test('a rule the parser is sure about never goes to a model', async () => {
  const api = await fakeModel(rule(1));
  const local = await fakeModel(rule(2));
  use(api, local);
  assert.equal(await amount(ruleset('If the amount is 50000 Taka or more, hold it as mule activity and keep checking the rest.')), 50000);
  assert.equal(api.seen.length + local.seen.length, 0);
});

test('the AI API is preferred, and only the API gets the key', async () => {
  const api = await fakeModel(rule(1));
  const local = await fakeModel(rule(2));
  use(api, local);
  assert.equal(await amount(odd()), 1);
  assert.equal(api.seen[0].path, '/v1/chat/completions');
  assert.equal(api.seen[0].auth, 'Bearer test-key');
  assert.ok(local.seen.every((r) => r.auth === undefined));
});

test('the local model steps in when the API is missing, down, slow or wrong', async () => {
  const local = await fakeModel(rule(2));
  use(null, local);
  assert.equal(await amount(odd()), 2);
  for (const reply of ['down', 'hang', 'not json', { when: {} }]) {
    use(await fakeModel(reply), local);
    assert.equal(await amount(odd()), 2, JSON.stringify(reply));
  }
});

test('without any model, or when all fail, the parser\'s own reading is used', async () => {
  const set = odd();
  const alone = await compileRuleset(set);
  assert.equal(alone.rules[0].then.decision, 'HOLD');
  use(await fakeModel('down'), await fakeModel('hang'));
  assert.deepEqual(await compileRuleset(set), alone);
});

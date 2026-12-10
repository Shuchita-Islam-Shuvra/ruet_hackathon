// Plays a night file (like Night_Watch_Night_0.json) against a running service,
// the way the grader does, and compares every graded field.
//
//   node scripts/replay.js [baseUrl] [file] [copies]
//
// `copies` plays the same night several times at once, under new session ids.

import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const base = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const file = process.argv[3] ?? new URL('../test/fixtures/night_0.json', import.meta.url);
const copies = Number(process.argv[4] ?? 1);
const night = JSON.parse(fs.readFileSync(file, 'utf8'));

const GRADED = ['decision', 'reason_codes', 'matched_rules', 'actions', 'balance_after', 'error'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

async function post(event) {
  const t = performance.now();
  const res = await fetch(`${base}/decide`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event),
  });
  return { status: res.status, body: await res.json(), ms: Math.round(performance.now() - t) };
}

async function play(session) {
  let checks = 0;
  let failed = 0;
  let slowest = 0;
  const check = (what, want, got) => {
    checks += 1;
    if (same(want, got)) return;
    failed += 1;
    console.log(`  ${session} ${what}: want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  };
  const deliver = async (d) => {
    const r = await post({ ...d.event, session_id: session });
    slowest = Math.max(slowest, r.ms);
    const at = `seq ${d.event.seq}`;
    check(`${at} status`, d.status, r.status);
    for (const f of GRADED) if (f in d.body) check(`${at} ${f}`, d.body[f], r.body[f]);
    for (const [f, v] of Object.entries(d.body.facts ?? {})) check(`${at} ${f}`, v, r.body.facts?.[f]);
  };

  const waves = [...night.waves];
  for (let i = 0; i < night.deliveries.length;) {
    const d = night.deliveries[i];
    if (d.block === undefined) {
      await deliver(d);
      i += 1;
      continue;
    }
    // One out-of-order wave: all its events at once, in the order of the file.
    const wave = night.deliveries.filter((x) => x.block === d.block);
    const order = waves.shift()?.order ?? wave.map((x) => x.event.seq);
    const sends = [];
    for (const seq of order) {
      sends.push(deliver(wave.find((x) => x.event.seq === seq)));
      await new Promise((r) => setTimeout(r, 30));
    }
    await Promise.all(sends);
    i += wave.length;
  }
  return { checks, failed, slowest };
}

const health = await fetch(`${base}/health`);
console.log(`GET /health -> ${health.status} ${await health.text()}`);
const results = await Promise.all(Array.from({ length: copies }, () => play(`S-${randomUUID()}`)));
const sum = (k) => results.reduce((a, r) => a + r[k], 0);
console.log(`${copies} night(s), ${sum('checks')} checks, ${sum('failed')} failed, slowest answer ${Math.max(...results.map((r) => r.slowest))} ms`);
process.exitCode = sum('failed') ? 1 : 0;

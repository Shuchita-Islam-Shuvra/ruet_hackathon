// Delivery layer: puts each night back in order (Problem Statement section 6).
//
// Every seq gets one slot. An event that is early waits in its slot, with its
// HTTP request left open, until its turn comes or the gap before it times out.
// Node runs this code on one thread, so no two events of a night ever overlap.

import { ApiError, checkAccounts, fingerprint } from './validate.js';
import { ACK, Night } from './night.js';

// When the gap timer fires, requests that already reached this machine may
// still sit in the socket queue. This short pause lets them in first.
const GRACE_MS = 25;

const ok = (body) => ({ status: 200, text: JSON.stringify(body) });
const fail = (status, code) => ({ status, text: JSON.stringify({ error: code }) });

class Slot {
  constructor(event) {
    this.event = event;
    this.print = fingerprint(event);
    this.arrived = performance.now();
    this.compiled = null;
    this.answer = new Promise((resolve) => { this.resolve = resolve; });
  }
}

class Session {
  constructor(accounts, compile) {
    this.accounts = accounts;
    this.compile = compile;
    this.slots = new Map(); // seq -> Slot, for every event accepted so far
    this.waiting = new Set(); // seqs accepted but not processed yet
    this.next = 1; // the seq whose turn it is
    this.gap = 1500;
    this.night = null;
    this.busy = false;
    this.timer = null;
    this.touched = Date.now();
  }

  /** Resolves to {status, text} once the event had its turn. */
  submit(event) {
    this.touched = Date.now();
    const known = this.slots.get(event.seq);
    if (known) {
      if (known.print !== fingerprint(event)) throw new ApiError(409, 'PAYLOAD_MISMATCH');
      return known.answer; // a duplicate gets the very same answer
    }
    if (event.seq < this.next) throw new ApiError(409, 'STALE_SEQ');

    const slot = new Slot(event);
    const rules = event.type === 'SESSION_START' ? event.config.rules : event.rules;
    if (rules) slot.compiled = this.compile(rules); // start now, used at the event's turn
    this.slots.set(event.seq, slot);
    this.waiting.add(event.seq);
    this.#pump();
    return slot.answer;
  }

  /** Processes every event whose turn has come. */
  async #pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.waiting.has(this.next)) {
      const slot = this.slots.get(this.next);
      let answer;
      try {
        // compile() only returns a promise when the AI fallback is needed.
        const compiled = slot.compiled instanceof Promise ? await slot.compiled : slot.compiled;
        answer = this.#process(slot.event, compiled);
      } catch (err) {
        console.error('processing failed', err);
        answer = fail(500, 'INTERNAL');
      }
      this.waiting.delete(this.next);
      this.next += 1;
      slot.resolve(answer);
    }
    this.busy = false;
    this.#watchGap();
  }

  #process(event, compiled) {
    if (event.type === 'SESSION_START') {
      this.gap = event.config.gap_timeout_ms;
      const noRules = { default: event.config.rules.default, rules: [], facts: [] };
      this.night = new Night(event.config, compiled ?? noRules);
      this.night.process(event);
      return compiled ? ok(ACK) : fail(422, 'COMPILATION_FAILED');
    }
    if (event.type === 'RULES_UPDATE') {
      if (compiled) this.night.ruleset = compiled; // otherwise the old ruleset stays
      this.night.process(event);
      return compiled ? ok(ACK) : fail(422, 'COMPILATION_FAILED');
    }
    return ok(this.night.process(event));
  }

  /** If someone waits behind a hole, give the hole up once its time is over. */
  #watchGap() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.waiting.size === 0) return;
    // A missing seq is known to be missing since the first later event arrived.
    let since = Infinity;
    for (const seq of this.waiting) since = Math.min(since, this.slots.get(seq).arrived);
    const delay = Math.max(0, since + this.gap - performance.now());
    this.timer = setTimeout(() => {
      this.timer = setTimeout(() => this.#giveUp(), GRACE_MS);
    }, delay);
  }

  #giveUp() {
    if (this.busy || this.waiting.size === 0) return;
    this.next = Math.min(...this.waiting);
    this.#pump();
  }
}

export class SessionStore {
  constructor(compile, { ttlMs = 12 * 3600_000 } = {}) {
    this.compile = compile;
    this.ttlMs = ttlMs;
    this.sessions = new Map();
    setInterval(() => this.#sweep(), 600_000).unref();
  }

  async submit(event) {
    let session = this.sessions.get(event.session_id);
    if (!session) {
      if (event.type !== 'SESSION_START') throw new ApiError(400, 'UNKNOWN_SESSION');
      session = new Session(new Set(event.config.accounts.map((a) => a.account_id)), this.compile);
      this.sessions.set(event.session_id, session);
    }
    checkAccounts(event, session.accounts);
    return session.submit(event);
  }

  /** Forgets nights that have been silent for hours. */
  #sweep() {
    const old = Date.now() - this.ttlMs;
    for (const [id, s] of this.sessions) if (s.touched < old && s.waiting.size === 0) this.sessions.delete(id);
  }
}

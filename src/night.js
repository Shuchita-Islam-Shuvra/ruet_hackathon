// One night's bank state and the decision pipeline (Problem Statement section 10).
// Purely synchronous: events are handed over one at a time, in seq order.

import { MONEY_IN, MONEY_OUT } from './validate.js';
import { factValue, isGradedFact } from './facts.js';
import { runRules } from './rules/evaluate.js';

export const ACK = Object.freeze({ decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] });

export class Night {
  constructor(config, ruleset) {
    this.balances = new Map(config.accounts.map((a) => [a.account_id, a.balance]));
    this.capacity = config.hold_capacity_per_hour;
    this.ruleset = ruleset;
    this.history = []; // every valid event already processed, in seq order
    this.bySeq = new Map();
    this.openHolds = new Map(); // seq -> held event
    this.holdsInHour = new Map(); // "YYYY-MM-DDTHH" -> number of final HOLDs
    this.frozen = new Set();
    this.confirmedFraud = new Set(); // payee accounts
  }

  /** Applies one event and returns the response body. */
  process(event) {
    event.time = Date.parse(event.ts);
    let body = ACK;
    if (MONEY_IN.has(event.type)) body = this.#moneyIn(event);
    else if (MONEY_OUT.has(event.type)) body = this.#moneyOut(event);
    else if (event.type === 'ANALYST_VERDICT') this.#verdict(event);
    this.history.push(event);
    this.bySeq.set(event.seq, event);
    return body;
  }

  #add(account, amount) {
    this.balances.set(account, this.balances.get(account) + amount);
  }

  #moneyIn(e) {
    this.#add(e.account_id, e.amount);
    return this.#answer(e, {
      decision: 'APPROVE',
      reasons: ['NONE'],
      why: `Money coming in: ${e.amount} Taka credited to ${e.account_id}.`,
    });
  }

  #moneyOut(e) {
    const available = this.balances.get(e.account_id);
    if (this.frozen.has(e.account_id)) {
      return this.#answer(e, {
        decision: 'DECLINE',
        reasons: ['ACCOUNT_FROZEN'],
        why: `Declined: ${e.account_id} was frozen earlier tonight.`,
      });
    }
    if (available < e.amount) {
      return this.#answer(e, {
        decision: 'DECLINE',
        reasons: ['INSUFFICIENT_FUNDS'],
        why: `Declined: the available balance ${available} is lower than the amount ${e.amount}.`,
      });
    }

    const cache = new Map();
    const getFact = (name) => {
      if (!cache.has(name)) cache.set(name, factValue(name, e, this));
      return cache.get(name);
    };
    const facts = {};
    for (const name of this.ruleset.facts) if (isGradedFact(name)) facts[name] = getFact(name);

    const result = runRules(this.ruleset, getFact);
    let { decision, reasons } = result;
    if (decision === 'HOLD') {
      const hour = e.ts.slice(0, 13);
      const used = this.holdsInHour.get(hour) ?? 0;
      if (used >= this.capacity) {
        decision = 'APPROVE';
        reasons = ['HOLD_CAPACITY_EXCEEDED'];
      } else {
        this.holdsInHour.set(hour, used + 1);
      }
    }

    const actions = [];
    if (result.freeze) {
      this.frozen.add(e.account_id);
      actions.push({ type: 'FREEZE', account_id: e.account_id });
    }
    if (decision !== 'DECLINE') this.#add(e.account_id, -e.amount); // a debit, or a reservation
    if (decision === 'HOLD') this.openHolds.set(e.seq, e);
    if (decision === 'APPROVE' && e.rail === 'INTERNAL') this.#add(e.counterparty.account_id, e.amount);

    const by = result.matched.length ? `by ${result.matched.join(', ')}` : 'by default, no rule matched';
    const seen = Object.entries(facts).map(([k, v]) => `${k}=${v}`).join(', ') || 'none read';
    return this.#answer(e, {
      decision,
      reasons,
      matched: result.matched,
      actions,
      facts,
      why: `${decision} ${by} (${reasons.join(', ')}); facts: ${seen}.`,
    });
  }

  #verdict(e) {
    const ref = this.bySeq.get(e.ref_seq);
    if (!ref) return; // never processed, given up, or still in the future
    const held = this.openHolds.get(e.ref_seq);
    if (held) {
      this.openHolds.delete(e.ref_seq);
      if (e.verdict === 'FRAUD') this.#add(held.account_id, held.amount);
      else if (held.rail === 'INTERNAL') this.#add(held.counterparty.account_id, held.amount);
    }
    if (e.verdict === 'FRAUD' && ref.type === 'TRANSFER') this.confirmedFraud.add(ref.counterparty.account_id);
  }

  #answer(e, { decision, reasons, matched = [], actions = [], facts = {}, why }) {
    return {
      decision,
      reason_codes: reasons,
      matched_rules: matched,
      actions,
      balance_after: this.balances.get(e.account_id),
      facts,
      explanation: why,
    };
  }
}

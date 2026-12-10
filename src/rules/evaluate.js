// The rule engine (Rule Language sections 1.2 - 1.4).

const fold = (s) => s.normalize('NFC').toLowerCase();

/** One comparison. False whenever the fact is missing or the types do not fit. */
export function compare(op, fact, value) {
  const missing = fact === null || fact === undefined;
  if (op === 'is_missing') return missing;
  if (missing) return false;
  const numbers = typeof fact === 'number' && typeof value === 'number';
  switch (op) {
    case 'eq': return fact === value;
    case 'neq': return typeof fact === typeof value && fact !== value;
    case 'gt': return numbers && fact > value;
    case 'gte': return numbers && fact >= value;
    case 'lt': return numbers && fact < value;
    case 'lte': return numbers && fact <= value;
    case 'in': return Array.isArray(value) && value.includes(fact);
    case 'not_in': return Array.isArray(value) && !value.includes(fact);
    case 'contains_any': {
      if (typeof fact !== 'string' || !Array.isArray(value)) return false;
      const text = fold(fact);
      return value.some((v) => typeof v === 'string' && text.includes(fold(v)));
    }
    default: return false;
  }
}

export function holds(cond, getFact) {
  if (cond.all) return cond.all.every((c) => holds(c, getFact));
  if (cond.any) return cond.any.some((c) => holds(c, getFact));
  if (cond.not) return !holds(cond.not, getFact);
  return compare(cond.op, getFact(cond.fact), cond.value);
}

/** Every fact name a condition reads, in reading order. */
export function factNames(cond, out = new Set()) {
  if (cond.all || cond.any) (cond.all ?? cond.any).forEach((c) => factNames(c, out));
  else if (cond.not) factNames(cond.not, out);
  else if (cond.fact) out.add(cond.fact);
  return out;
}

/** Ascending order by Unicode code point (not by UTF-16 unit). */
export function byCodePoint(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d) return d;
  }
  return x.length - y.length;
}

const SEVERITY = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

/**
 * Runs a compiled ruleset. The strictest matched decision wins
 * (DECLINE > HOLD > APPROVE); reason codes are the distinct reasons of the
 * matched rules that say this winning decision, in evaluation order, with NONE
 * only when there is no other. (Both confirmed by the organisers.)
 */
export function runRules(ruleset, getFact) {
  const matched = [];
  for (const rule of ruleset.rules) {
    if (!holds(rule.when, getFact)) continue;
    matched.push(rule);
    if (rule.stop) break;
  }
  if (matched.length === 0) {
    return { decision: ruleset.default.decision, reasons: [ruleset.default.reason], matched: [], freeze: false };
  }
  let decision = 'APPROVE';
  for (const { then } of matched) if (SEVERITY[then.decision] > SEVERITY[decision]) decision = then.decision;
  const winners = matched.filter((r) => r.then.decision === decision);
  const reasons = [...new Set(winners.map((r) => r.then.reason))].filter((r) => r !== 'NONE');
  return {
    decision,
    reasons: reasons.length ? reasons : ['NONE'],
    matched: matched.map((r) => r.id),
    freeze: matched.some((r) => r.then.decision === 'DECLINE' && r.then.freeze),
  };
}

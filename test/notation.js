// Prints a condition in the short notation of corpus.js.

const PAYEE_FACTS = /^counterparty\./;

export function show(node) {
  if (node.not) return `not(${show(node.not)})`;
  if (node.any) return `any(${node.any.map(show).join(', ')})`;
  if (node.all) {
    // "it is a transfer to a payee they have never paid" reads a transfer-only
    // fact, so saying the type as well changes nothing.
    const implied = node.all.some((c) => c.fact && PAYEE_FACTS.test(c.fact) && c.op !== 'is_missing');
    const rest = node.all.filter((c) => !(implied && c.fact === 'event.type' && c.op === 'eq' && c.value === 'TRANSFER'));
    return rest.length === 1 ? show(rest[0]) : `all(${rest.map(show).join(', ')})`;
  }
  return `${node.fact} ${node.op}${node.op === 'is_missing' ? '' : ` ${JSON.stringify(node.value)}`}`;
}

export const showThen = (r) =>
  `${r.then.decision} ${r.then.reason}${r.then.freeze ? ' freeze' : ''}${r.stop ? ' stop' : ''}`;

/** Order inside all/any does not change the meaning. */
export function canon(text) {
  const parse = (s) => {
    let i = 0;
    const node = () => {
      const m = /^(all|any|not)\(/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        const kids = [];
        while (s[i] !== ')') {
          kids.push(node());
          if (s.startsWith(', ', i)) i += 2;
        }
        i += 1;
        return `${m[1]}(${kids.sort().join(', ')})`;
      }
      let depth = 0;
      let quoted = false;
      const from = i;
      for (; i < s.length; i++) {
        if (s[i] === '"') quoted = !quoted;
        if (quoted) continue;
        if (s[i] === '[') depth++;
        if (s[i] === ']') depth--;
        if (depth === 0 && (s[i] === ')' || s.startsWith(', ', i))) break;
      }
      return s.slice(from, i);
    };
    return node();
  };
  return parse(text);
}

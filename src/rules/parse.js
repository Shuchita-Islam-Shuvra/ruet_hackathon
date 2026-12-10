// Step 3 of reading a rule: the structure of the condition (all / any / not),
// and the entry point that runs all steps.

import { normalize } from './normalize.js';
import { splitOutcome } from './outcome.js';
import { readPhrase } from './leaves.js';

const COUNT = { one: 1, two: 2, both: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const THINGS = '(?:these|those|the following|following|things?|conditions?|statements?|signs?|points?|checks?|facts?|tests?|below|parts?)';
const QUANT = '(?:all|any|each|every|either|both|one|two|three|four|five|six|seven|\\d+|at least|these|the following)';

/** Rewrites group openers to ‹all:n› / ‹any:n› and drops remarks without meaning. */
function markGroups(text) {
  let s = ` ${text} `;
  s = s.replace(/,? ?\b(?:and )?(?:on top of|in addition to|besides|apart from|added to|beyond) (?:(?:all|both|either|any|each)(?: of)? )?(?:that|those|these|this|them|it)(?: (?:two|three))?\b,?/g, (m) => (/\band\b|^,/.test(m) ? ' and ' : ' '))
    .replace(/,? or both\b(?= ?(?:[,.;)]|$))/g, ' ')
    .replace(/\((?:\d|[a-e]|i{1,3}|iv|v)\) ?/g, ' ')
    .replace(/(?<=[:;,.] ?|and |or )\b(?:first|second|third|fourth|fifth|sixth|last|final)(?:ly)?[,:] /g, ' ')
    .replace(/(?<=[:;] ?)(?:\d|[a-e])[).] /g, ' ')
    .replace(/(?<=[:;.,] ?)(?:number |the )?(?:one|two|three|four|five|first(?: one)?|second(?: one)?|third(?: one)?)(?: is)?: /g, ' ')
    .replace(/,? ?\b(?:which|that) (?:is|are) (?:always|never) (?:true|false)\b/g, ' ');

  // "... are both true", "... all hold" after the fact.
  s = s.replace(/(?<=[a-z›] )(?:(?:are|is|must be|have to be) )?(?:both|all|all three|all of them)(?: (?:be|are))? (?:true|hold|holds|met|apply|the case)(?: (?:at once|together|at the same time))*\b(?! ?:)/g, ' ');

  // Openers that end in a colon (or are followed by a comma / dash).
  const header = new RegExp(`(?:(?<=[,;:.(‹›] ?)|(?<=\\b(?:and|or|if|that|when|both|either) )|^ *)((?:(?!\\b(?:and|or)\\b)[^,;:.()‹›])*\\b${QUANT}\\b(?:(?!\\b(?:or)\\b)[^,;:.()‹›])*)([:,.])`, 'g');
  s = s.replace(header, (m, full, end) => {
    // "both any one of these: ...": the first word opens a group of its own.
    const [, outer, h] = /^((?: *(?:both|either)\b(?! (?:of|these|the|are|is|have|must|conditions?|things?)\b))*)(.*)$/.exec(full);
    const things = new RegExp(`\\b${THINGS}\\b`).test(h) || /\b(?:true|hold|holds|met|together|apply|applies|happen|come)\b/.test(h);
    if (!things || (end !== ':' && !new RegExp(`\\b${THINGS}\\b`).test(h))) return m;
    const g = h.replace(/\b(?:every|each|all) one\b|\bevery single one\b/g, 'all');
    const any = /\bany\b|\beither\b|\bat least (?:one|1)\b|\bone (?:or more )?of\b|\bone (?:is|will be) enough\b|\bone or more\b/.test(g);
    const none = /\bnone of\b/.test(h);
    const num = /\b(one|two|both|three|four|five|six|seven|\d+)\b(?! or more)/.exec(h.replace(/\b(?:any|at least|each|every) one\b|\bat least 1\b|\bone (?:or more )?of\b/g, ' '));
    const n = num ? COUNT[num[1]] ?? Number(num[1]) : 0;
    return `${outer}${none ? ' ‹not› ' : ' '}‹${any || none ? 'any' : 'all'}:${n}› `;
  });

  // Openers without punctuation: "any one of A, B or C", "all of A and B".
  s = s.replace(/\b(?:all|each|every one) of (?=(?:the|it|this|‹))/g, ' ‹all:0› ')
    .replace(/(?<!every |each )\b(?:any(?: one)?|at least (?:one|1)|one) of (?=(?:the (?!same)|it|this|‹(?![kv])))/g, ' ‹any:0› ');

  // Connecting words.
  s = s.replace(/,? ?\b(?:and|but) (?:also|at the same time|in addition|additionally|moreover|furthermore|besides|as well|then|too)\b,?/g, ' and ')
    .replace(/,? ?\b(?:as well as|along with|together with|combined with|coupled with|while|whilst|plus|additionally|in addition|moreover|furthermore|but|yet)\b,?/g, ' and ')
    .replace(/\bor (?:else|alternatively|otherwise|instead)\b,?|\balternatively\b,?/g, ' or ');
  return s.replace(/ +/g, ' ').trim();
}

const MARK = /‹[^›]*›|[,;:.()]|\b(?:and|or|both|either)\b/g;

function tokenize(text) {
  const out = [];
  let from = 0;
  const words = (to) => {
    const t = text.slice(from, to).trim();
    if (t) out.push({ t: 'words', text: t });
  };
  for (const m of text.matchAll(MARK)) {
    if (m[0][0] === '‹' && !/^‹(?:not|all|any|none)\b/.test(m[0])) continue; // part of a phrase
    words(m.index);
    from = m.index + m[0].length;
    const x = m[0];
    if (x === '‹not›') out.push({ t: 'not' });
    else if (x.startsWith('‹none')) out.push({ t: 'leaf', node: x.includes('all') ? { all: [] } : { any: [] } });
    else if (x.startsWith('‹')) out.push({ t: 'open', mode: x.slice(1, 4), n: Number(/\d+/.exec(x)[0]), list: true });
    else if (x === 'both') out.push({ t: 'open', mode: 'all', n: 2 });
    else if (x === 'either') out.push({ t: 'open', mode: 'any', n: 0 });
    else if (x === '(') out.push({ t: 'lp' });
    else if (x === ')') out.push({ t: 'rp' });
    else out.push({ t: 'sep', s: x });
  }
  words(text.length);
  return out;
}

const FILLER = /^(?:the|a|an|it|is|are|be|was|to|of|that|this|these|those|if|when|whenever|also|then|there|both|all|true|hold|holds|together|at|once|same|time|still|just|only|as|well|too|for|on|top|must|should|has|have|case|following|while|with|in|addition|even|because|where|so|event|payment|transaction|customer|things|conditions|we|see|you|look|check|rule|matches|applies|happens|taka|plus|same|one|two|three|come|comes|by)$/;

/** Turns the word tokens into leaves, re-joining phrases that an inner "and"/"or" cut. */
function readLeaves(tokens, dict) {
  const out = [];
  let sure = true;
  let prev = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.t !== 'words') {
      out.push(tok);
      continue;
    }
    let text = tok.text;
    if (!text.includes('‹') && text.split(' ').every((w) => FILLER.test(w.replace(/[^a-z]/g, '')) || w === '')) continue;
    let read = readPhrase(text, dict, prev);
    // A phrase without a comparison of its own was probably cut in two.
    for (let j = i; !read.leaves.length || !read.sure;) {
      let k = j + 1;
      let glue = '';
      while (tokens[k] && ['sep', 'lp', 'rp'].includes(tokens[k].t) && k - j <= 2) {
        glue += tokens[k].t === 'sep' ? `${/\w/.test(tokens[k].s) ? ' ' : ''}${tokens[k].s} ` : ' ';
        k += 1;
      }
      if (!tokens[k] || tokens[k].t !== 'words') break;
      const alone = readPhrase(tokens[k].text, dict, prev);
      if (read.leaves.length && alone.sure) break;
      text += `${glue}${tokens[k].text}`;
      const joined = readPhrase(text.replace(/ +/g, ' '), dict, prev);
      j = k;
      if (joined.sure) {
        read = joined;
        i = k;
        break;
      }
      if (!read.leaves.length && joined.leaves.length) {
        read = joined;
        i = k;
      }
    }
    if (!read.leaves.length) {
      sure = false;
      continue;
    }
    if (!read.sure) sure = false;
    prev = read.leaves.at(-1).fact;
    out.push({ t: 'leaf', node: read.leaves.length === 1 ? read.leaves[0] : { all: read.leaves } });
  }
  return { tokens: out, sure };
}

/**
 * Recursive descent. The desk never says a bare "A and B or C", so inside one
 * group every connector is the same word; the other word closes the group.
 */
class Grouper {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
    this.sure = true;
  }

  /** Reads the connector between two items without consuming it. */
  peek() {
    let p = this.pos;
    let strength = 0;
    let conn = null;
    for (; this.tokens[p]?.t === 'sep'; p++) {
      const s = this.tokens[p].s;
      if (s === 'and' || s === 'or') conn = conn ?? s;
      else strength = Math.max(strength, s === ',' || s === ':' ? 1 : s === ';' ? 2 : 3);
    }
    const t = this.tokens[p]?.t;
    return { conn, strength, next: p, end: !t || t === 'rp' };
  }

  item(outer) {
    while (this.tokens[this.pos]?.t === 'sep') this.pos += 1;
    const tok = this.tokens[this.pos];
    if (!tok || tok.t === 'rp') return null;
    this.pos += 1;
    if (tok.t === 'leaf') return tok.node;
    if (tok.t === 'not') {
      const child = this.item(outer);
      return child && { not: child };
    }
    if (tok.t === 'lp') {
      const node = this.sequence(null, []);
      if (this.tokens[this.pos]?.t === 'rp') this.pos += 1;
      return node;
    }
    return this.group(tok, outer);
  }

  group({ mode, n, list }, outer) {
    const own = mode === 'all' ? 'and' : 'or';
    const me = { mode, own, strength: 0, list, count: 0 };
    const items = [];
    let closed = false; // the last item was introduced by a final "and"/"or"
    let spoken = false; // our own connector word was heard
    let commas = false; // items were listed without a word between them
    for (;;) {
      const node = this.item([...outer, me]);
      if (!node) break;
      items.push(node);
      const { conn, strength, next, end } = this.peek();
      if (end) break;
      // "both [this group] and ...": the group around us still waits for this very word.
      const full = n ? items.length >= n : closed || (items.length >= 2 && !commas);
      if (full && outer.some((g) => !g.list && g.count === 0 && g.own === conn)) break;
      if (closed && commas) break; // "A, B, and C" is complete
      me.count = items.length;
      if (n && items.length >= n) break;
      const parentLists = outer.filter((g) => g.list);
      const parentStrength = Math.max(0, ...outer.map((g) => g.strength));

      // A stronger mark than ours belongs to the group around us.
      if (strength >= 2 && me.strength < 2 && (items.length > 1 || parentStrength >= 2) && outer.length) break;
      if (strength >= 2 && !list && outer.length) break;
      if (strength === 3 && !list) break;

      if (conn && conn !== own && strength === 0 && me.last >= 1) {
        // "either A, or B and C": without a comma the word binds to its neighbour.
        this.pos = next;
        const more = this.item([...outer, me]);
        if (more) items.push(wrap(conn === 'and' ? 'all' : 'any', [items.pop(), more]));
        const after = this.peek();
        if (after.end || after.conn !== own) break;
        this.pos = after.next;
        me.last = after.strength;
        continue;
      }
      if (conn && conn !== own) {
        // "any one of these: A, B, and C" - the word only ends the list.
        const listEnd = list && mode === 'any' && conn === 'and' && !spoken && !closed && strength >= 1
          && (items.length > 1 || strength >= 2 || !parentLists.length);
        if (!listEnd) break;
        closed = true;
      } else if (conn === own) {
        if (closed) {
          const sameWay = strength === me.last && (strength !== 1 || !outer.length);
          const taker = outer.some((g) => g.mode === mode);
          if (!sameWay && strength >= 1 && taker) break;
          if (outer.at(-1)?.mode === mode && strength >= 1 && !sameWay) break;
        }
        spoken = true;
        closed = true;
      } else {
        if (closed) break; // a comma after the final item
        if (strength === 0) break;
        commas = true;
      }
      me.strength = Math.max(me.strength, strength);
      me.last = strength;
      this.pos = next;
    }
    if (items.length < 2 && !(list && n === 1)) this.sure = false;
    if (n && items.length !== n) this.sure = false;
    return wrap(mode, items);
  }

  /** A run of items with no opener: the whole condition, or a bracket. */
  sequence(_, outer) {
    const items = [];
    const conns = [];
    const marks = { and: [], or: [] };
    for (;;) {
      const node = this.item(outer);
      if (!node) break;
      items.push(node);
      const { conn, strength, next, end } = this.peek();
      if (end) break;
      conns.push(conn);
      if (conn) marks[conn].push(strength);
      this.pos = next;
    }
    if (!items.length) return null;
    const ors = conns.filter((c) => c === 'or').length;
    const ands = conns.filter((c) => c === 'and').length;
    if (!ors) return wrap('all', items);
    if (!ands) return wrap('any', items);
    // "A and B; or C": the connector with the stronger mark splits first.
    // Without such a mark (which the desk never does) "and" binds tighter.
    const andSplits = Math.min(...marks.and) > Math.max(...marks.or);
    const [cut, outside, inside] = andSplits ? ['and', 'all', 'any'] : ['or', 'any', 'all'];
    if (Math.min(...marks[cut]) < 2 || Math.max(...marks[cut === 'or' ? 'and' : 'or']) >= 2) this.sure = false;
    const groups = [[items[0]]];
    conns.forEach((c, i) => (c === cut ? groups.push([items[i + 1]]) : groups.at(-1).push(items[i + 1])));
    return wrap(outside, groups.map((g) => wrap(inside, g)));
  }
}

const wrap = (mode, items) => (items.length === 1 ? items[0] : { [mode]: items });

/** Flattens all-in-all and any-in-any; the meaning stays the same. */
function tidy(node) {
  if (node.not) return { not: tidy(node.not) };
  const mode = node.all ? 'all' : node.any ? 'any' : null;
  if (!mode) return node;
  const items = node[mode].map(tidy).flatMap((c) => (c[mode]?.length ? c[mode] : [c]));
  return items.length === 1 ? items[0] : { [mode]: items };
}

/**
 * Reads one rule text.
 * @returns {{when: object, then: object, stop: boolean, sure: boolean} | null}
 *   `sure` is false when some word could not be placed; null when no outcome is said.
 */
export function parseRule(text) {
  const dict = normalize(text);
  const outcome = splitOutcome(dict.text);
  if (!outcome) return null;
  // The outcome may sit in the middle: "For students, hold it ... if the amount is ...".
  const nodes = [];
  let sure = outcome.sure;
  for (const part of outcome.parts) {
    const read = readLeaves(tokenize(markGroups(part)), dict);
    const grouper = new Grouper(read.tokens);
    const node = grouper.sequence(null, []);
    if (node) nodes.push(node);
    if (!node || !read.sure || !grouper.sure || grouper.pos < read.tokens.length) sure = false;
  }
  // The outcome is clear but the condition is not: that is a fact the table does not
  // define, so it counts as missing and the rule never matches.
  if (!nodes.length) return { when: { fact: 'undefined', op: 'eq', value: true }, then: outcome.then, stop: outcome.stop, sure: false };
  return { when: tidy(wrap('all', nodes)), then: outcome.then, stop: outcome.stop, sure };
}

/** For debugging: the intermediate texts. */
export function explain(text) {
  const dict = normalize(text);
  const outcome = splitOutcome(dict.text);
  return { normal: dict.text, lists: dict.lists, marked: outcome?.parts.map(markGroups) };
}

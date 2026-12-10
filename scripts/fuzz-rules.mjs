// Says random conditions in English, reads them back, and compares.
//   node scripts/fuzz-rules.mjs [count] [seed]
import { parseRule, explain } from '../src/rules/parse.js';
import { canon, show } from '../test/notation.js';

let seed = Number(process.argv[3] ?? 1);
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const THIS = () => pick(['before this one', 'before this event']);
const KINDS = () => pick(['(transfers, MFS cash-outs, card payments or bill payments)', '(transfers, MFS cash-outs, card payments and bill payments)']);
const cmp = (n, unit = '') => pick([
  ['gte', `${n}${unit} or more`], ['gte', `at least ${n}${unit}`], ['lte', `${n}${unit} or less`], ['lte', `no more than ${n}${unit}`],
  ['gt', `more than ${n}${unit}`], ['lt', `less than ${n}${unit}`],
]);
const num = (fact, lo, hi, unit, forms) => () => {
  const n = int(lo, hi);
  const [op, words] = cmp(n, unit);
  return [`${fact} ${op} ${n}`, pick(forms)(words)];
};
const since = (fact, forms) => num(fact, 1, 240, ' minutes', [...forms, ...[]]);
const ago = (w) => w.replace(/ minutes( or (?:more|less))?$/, ' minutes ago$1');
const count = (fact, win, what) => num(fact, 1, 9, '', [
  (w) => `the number of ${what} in the ${win} minutes ${THIS()} is ${w}`,
]);
const LEAVES = [
  num('event.amount', 1, 200000, ' Taka', [(w) => `the amount is ${w}`]),
  num('event.amount', 1, 200000, '', [(w) => `the amount is ${w}`]),
  since('f.mins_since_sim_swap', [(w) => `the customer's SIM was swapped ${ago(w)}`, (w) => `the customer's latest SIM swap was ${ago(w)}`]),
  since('f.mins_since_reset', [(w) => `the customer's password was reset ${ago(w)}`, (w) => `the customer's last password reset was ${ago(w)}`]),
  since('f.mins_since_device_change', [(w) => `the customer's latest device change was ${ago(w)}`]),
  since('f.mins_since_login', [(w) => `the customer's last successful login was ${ago(w)}`]),
  since('f.mins_since_fail', [(w) => `the customer's last failed login was ${ago(w)}`]),
  since('counterparty.mins_since_beneficiary_add', [(w) => `the customer last added this payee as a beneficiary ${ago(w)}`]),
  num('counterparty.first_seen_days', 0, 400, ' days', [(w) => `the customer first paid this payee ${w.replace(/ days( or (?:more|less))?$/, ' days ago$1')}`]),
  num('event.customer.last_active_days', 1, 400, ' days', [(w) => `the customer was last active ${w} before tonight`]),
  num('event.customer.account_age_days', 1, 400, ' days', [(w) => `the customer's account was opened ${w.replace(/ days( or (?:more|less))?$/, ' days ago$1')}`]),
  num('txn.amount_pct_of_monthly_avg', 1, 900, ' percent', [(w) => `the amount is ${w} of the customer's average monthly outgoing amount`]),
  num('txn.hour', 0, 23, '', [(w) => `the hour on the clock in Dhaka is ${w}`, (w) => `the hour in Dhaka is ${w}`]),
  num('account.balance', 0, 90000, ' Taka', [(w) => `the customer could still spend ${w} from the account just before this event`]),
  ...[20, 30, 45, 60].map((n) => count(`f.failed_logins_${n}m`, n, 'failed logins by the same customer')),
  ...[20, 30, 45, 60].map((n) => num(`f.failed_logins_${n}m`, 1, 9, '', [(w) => `the customer failed to log in ${/or (more|less)/.test(w) ? `${w} times` : `${w} times`} in the ${n} minutes ${THIS()}`])),
  ...[10, 15, 20, 25, 30].map((n) => () => num(`f.out_count_${n}m`, 1, 9, '', [(w) => `the number of outgoing payments ${KINDS()} from the same account in the ${n} minutes ${THIS()} is ${w}`])()),
  ...[15, 30, 60, 90].map((n) => () => num(`f.out_sum_${n}m`, 1, 99999, ' Taka', [(w) => `the total of the outgoing payments ${KINDS()} from the same account in the ${n} minutes ${THIS()} is ${w}`])()),
  num('f.out_sum_30m_inc', 1, 99999, ' Taka', [(w) => `the total of the outgoing payments ${KINDS()} from the same account in the 30 minutes ${THIS()}, counting this one, is ${w}`]),
  count('f.card_cnt_5m', 5, 'card payments with the same card'),
  count('f.small_card_10m', 10, 'card payments of 100 Taka or less with the same card'),
  count('f.dev_big_60m', 60, 'transfers or MFS cash-outs of at least 10000 Taka from the same device'),
  count('f.dev_fail_30m', 30, 'failed logins on the same device'),
  num('f.senders_to_cp_60m', 1, 9, '', [(w) => `the number of different accounts that sent transfers to the same payee in the 60 minutes ${THIS()}, this one included, is ${w}`]),
  num('f.payers_60m', 1, 9, '', [(w) => `the number of different accounts that sent transfers to the same payee in the 60 minutes ${THIS()} is ${w}`]),
  num('f.agents_90m', 1, 9, '', [(w) => `the account used ${w} different MFS agents for cash-outs in the 90 minutes ${THIS()}, counting this one`]),
  num('f.tr_max_60m', 1, 99999, ' Taka', [(w) => `the largest transfer from the same account in the 60 minutes ${THIS()} is ${w}`]),
  () => pick([['counterparty.is_new eq true', 'the payee is one this customer has never paid before'], ['counterparty.is_new eq true', "it's a transfer to a payee they have never paid before"], ['counterparty.is_new eq false', 'the customer has paid this payee before']]),
  () => ['counterparty.confirmed_fraud eq true', pick(["the bank's analysts have confirmed this payee as a fraudster", 'the payee has been confirmed as a fraudster'])],
  () => pick([['txn.geo_is_home eq true', "the event was made in the customer's home city or district"], ['txn.geo_is_home eq false', "the event was made somewhere other than the customer's home city"]]),
  () => pick([['event.rail eq "RTGS"', 'it was sent by RTGS'], ['event.rail in ["NPSB","BEFTN"]', 'the rail is one of NPSB, BEFTN'], ['event.rail not_in ["INTERNAL"]', 'the rail is none of these: INTERNAL'], ['event.rail neq "NPSB"', 'the rail is something other than NPSB']]),
  () => pick([['event.customer.segment eq "ELDERLY"', 'the customer is elderly'], ['event.customer.segment in ["STUDENT","GENERAL","ELDERLY"]', "the customer's segment is one of STUDENT, GENERAL or ELDERLY"]]),
  () => ['event.customer.age_band eq "60+"', 'the customer is aged 60 or more'],
  () => pick([['event.memo contains_any ["cash and carry","Prize, or not"]', 'the memo contains any of these, ignoring case: "cash and carry", "Prize, or not"'], ['event.memo is_missing', 'the memo is missing or null'], ['event.memo contains_any ["লটারি"]', 'the memo contains any of these, ignoring case: "লটারি"']]),
  () => pick([['event.merchant.country not_in ["BD"]', 'the merchant\'s country is none of these: "BD"'], ['event.merchant.category in ["GROCERY","FUEL"]', 'the merchant\'s category is one of "GROCERY", "FUEL"'], ['event.entry_mode eq "ONLINE"', 'the card was used online']]),
  () => pick([['event.type eq "MFS_CASHOUT"', "it's an MFS cash-out"], ['event.type eq "CARD_TXN"', "it's a card payment"]]),
  () => ['f.mins_since_sim_swap is_missing', "the minutes since the customer's latest SIM swap is missing or null"],
  () => pick([['f.last_reset_method eq "CALL_CENTER"', "the method of the customer's latest password reset is \"CALL_CENTER\""], ['f.last_memo contains_any ["x y"]', 'the memo of the latest earlier transfer from the same account contains any of these, ignoring case: "x y"']]),
  () => ['undefined gte 70', "the customer's risk score is 70 or more"],
];

/** [meaning, English, simple?] */
function say(depth) {
  const r = rnd();
  if (depth === 0 || r < 0.35) { const [m, e] = pick(LEAVES)(); return [m, e, true]; }
  if (r < 0.45) { const [m, e] = say(depth - 1); return [`not(${m})`, `it is not the case that ${e}`, false]; }
  const mode = pick(['all', 'any']);
  const word = mode === 'all' ? 'and' : 'or';
  const n = rnd() < 0.6 ? 2 : int(3, 4);
  const kids = Array.from({ length: n }, () => say(depth - 1));
  const flat = kids.every((k) => k[2]);
  const meaning = `${mode}(${kids.map((k) => k[0]).join(', ')})`;
  if (n === 2) return [meaning, `${mode === 'all' ? 'both' : 'either'} ${kids[0][1]} ${word} ${kids[1][1]}`, false];
  const open = mode === 'all' ? pick(['all of these are true', 'all of these', `all ${['three', 'four'][n - 3]} of these hold`]) : pick(['any one of these is true', 'any one of these', 'at least one of these is true']);
  if (!flat && kids.some((k) => k[1].includes(';'))) return say(depth); // nobody could follow that
  const sep = flat ? ', ' : '; ';
  return [meaning, `${open}: ${kids.slice(0, -1).map((k) => k[1]).join(sep)}${sep}${word} ${kids.at(-1)[1]}`, false, !flat];
}

function rule() {
  let m;
  let e;
  if (rnd() < 0.6) {
    const kids = Array.from({ length: int(1, 3) }, () => say(2));
    if (kids.slice(0, -1).some((k) => k[3])) return rule();
    m = kids.length === 1 ? kids[0][0] : `all(${kids.map((k) => k[0]).join(', ')})`;
    e = kids.map((k) => k[1]).join(', and ');
  } else [m, e] = say(3);
  const end = pick(["decline it as an account takeover, freeze the account, and don't check any further rules", 'hold it for the analysts as mule activity, and keep checking the rest']);
  return [m, rnd() < 0.5 ? `If ${e}, then ${end}.` : `${end[0].toUpperCase()}${end.slice(1)} if ${e}.`];
}

const flatten = (text) => { // all-in-all and any-in-any mean the same as one flat group
  let s = text;
  for (const g of ['all', 'any']) {
    for (let again = true; again;) {
      again = false;
      const at = [...s.matchAll(new RegExp(`(?<=(?:^|[(, ]))${g}\\(`, 'g'))].map((m) => m.index);
      for (const i of at) {
        const kids = split(s, i + 4);
        const k = kids.list.findIndex((x) => x.startsWith(`${g}(`));
        if (k < 0) continue;
        kids.list[k] = kids.list[k].slice(4, -1);
        s = `${s.slice(0, i + 4)}${kids.list.join(', ')}${s.slice(kids.end)}`;
        again = true;
        break;
      }
    }
  }
  return s;
};
function split(s, from) {
  const list = [];
  let depth = 0; let quoted = false; let start = from; let i = from;
  for (; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') { if (depth === 0) break; depth--; } else if (ch === ',' && depth === 0) { list.push(s.slice(start, i)); start = i + 2; }
  }
  list.push(s.slice(start, i));
  return { list, end: i };
}

const total = Number(process.argv[2] ?? 2000);
let bad = 0; let sureBad = 0; let unsure = 0;
for (let i = 0; i < total; i++) {
  const [want, text] = rule();
  const r = parseRule(text);
  const got = r ? show(r.when) : 'null';
  if (r && !r.sure) unsure++;
  if (canon(flatten(got)) === canon(flatten(want))) continue;
  bad++;
  if (r?.sure) sureBad++;
  if (bad <= 6) console.log(`X ${text}\n  want ${flatten(want)}\n  got  ${got}  sure=${r?.sure}\n  ${explain(text).marked}\n`);
}
console.log({ total, bad, sureBad, unsure });

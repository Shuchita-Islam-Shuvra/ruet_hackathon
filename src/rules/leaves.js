// Step 4 of reading a rule: link one phrase to its keyword(s).
//
// A phrase is either about the night's history ("failed to log in ‹c:gte:2:times›
// ‹w45›") or about the current event ("the amount is ‹c:gte:50000:tk›").
// History phrases are reduced to a frame - what is measured, over which events,
// in which window, sharing which key - and the frame is looked up in the table.

import { FEATURES } from '../facts.js';

const CODE = { TRANSFER: 'T', MFS_CASHOUT: 'M', CARD_TXN: 'C', BILL_PAY: 'B', LOGIN: 'L', SIM_SWAP: 'S', DEVICE_CHANGE: 'D', PASSWORD_RESET: 'P' };
const TYPE = { ...Object.fromEntries(Object.entries(CODE).map(([k, v]) => [v, k])), N: 'BENEFICIARY_ADD', Y: 'SALARY_CREDIT', R: 'REMITTANCE_IN', V: 'ANALYST_VERDICT', F: 'LOGIN', W: 'LOGIN' };
const KEY = { account_id: 'account', 'customer.id': 'customer', card_id: 'card', device_id: 'device', 'counterparty.account_id': 'payee' };
const FILTER = { 'f.dev_big_60m': 'gte:10000', 'f.small_card_10m': 'lte:100', 'f.out_new_sum_90m': 'new' };
const sorted = (s) => [...new Set(s)].sort().join('');

// The keyword table once more, as frames.
const FRAMES = Object.entries(FEATURES).map(([name, f]) => ({
  name,
  agg: f.agg,
  field: f.field,
  kinds: name.includes('fail') ? 'F' : name === 'f.mins_since_login' ? 'W' : sorted(f.types.map((t) => CODE[t]).join('')),
  key: KEY[f.key],
  win: f.win ?? null,
  inc: !!f.inc,
  filter: FILTER[name] ?? null,
}));

const ENUMS = {
  'event.customer.segment': ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'],
  'event.customer.age_band': ['18-25', '26-35', '36-45', '46-59', '60+'],
  'event.rail': ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'],
  'event.entry_mode': ['ONLINE', 'POS'],
  'event.verdict': ['FRAUD', 'LEGIT'],
};
const enumOf = (vals) => {
  const strings = vals.filter((v) => typeof v === 'string');
  if (!strings.length) return null;
  return Object.keys(ENUMS).find((f) => strings.every((v) => ENUMS[f].includes(v))) ?? null;
};

const OP = /‹(?:c:(\w+):(-?\d+):(\w*)|(in|nin|has|eq|neq)(\d+)|(miss))›/;
const OPS = new RegExp(OP.source, 'g');
const LAST = /\b(?:last|latest|most recent|most recently|previous|preceding|earlier)\b/;
const UNKNOWABLE = /\b(?:risk|score|rating|blacklist\w*|watchlist|velocity|reputation|limit|probability|likelihood|suspicio\w*|credit score|trust)\b/;

function readOp(m, lists) {
  if (m[1]) return { op: m[1], value: Number(m[2]), unit: m[3] };
  if (m[6]) return { op: 'is_missing' };
  const list = lists[Number(m[5])];
  if (m[4] === 'eq') return { op: 'eq', value: list[0] };
  if (m[4] === 'neq') return { op: 'neq', value: list[0] };
  return { op: { in: 'in', nin: 'not_in', has: 'contains_any' }[m[4]], value: list };
}

const leaf = (fact, { op, value }) => (op === 'is_missing' ? { fact, op } : { fact, op, value });

// ---------------------------------------------------------------- history

function keysIn(text) {
  const keys = new Set();
  if (/\bpayees?\b|\bbeneficiar|\brecipient|\breceiving account|\breceiver/.test(text)) keys.add('payee');
  if (/\bdevice\b|\bphone\b/.test(text)) keys.add('device');
  if (/\bcard\b/.test(text)) keys.add('card');
  if (/\baccount\b/.test(text)) keys.add('account');
  if (/\bcustomer(?:'s)?\b|\bthey\b|\btheir\b|\bthem\b/.test(text)) keys.add('customer');
  return keys;
}

const NEW_PAYEE = /\b(?:(?:whose|where the|to|with|for) )?(?:(?:a |an |the |any |this |some |that )?(?:brand[- ])?(?:new|first[- ]time) (?:payees?|beneficiar(?:y|ies)|recipients?)|(?:(?:a |an |the |this )?(?:payees?|someone|somebody|people|anyone|accounts?|persons?|recipients?|beneficiar(?:y|ies)) )?(?:(?:that|who|whom|which) )?(?:(?:the|this|that|same) )*(?:customer|account|sender|they|it|he or she)?(?: (?:has|have|had))? ?(?:never|not)(?: (?:yet|ever|once|been|before))* paid(?: (?:by (?:the|this) (?:customer|account)|to|until now|yet|a|the|this|that|payee|person|recipient|account|anything|them))*(?: (?:before|earlier|previously|until now|so far))*)\b/;

function frameOf(text, win) {
  let t = text.replace(/‹w\d+›/g, ' ');
  const inc = /‹inc›/.test(t);
  const exc = /‹exc›/.test(t);
  let filter = null;
  if (NEW_PAYEE.test(t)) {
    filter = 'new';
    t = t.replace(NEW_PAYEE, ' ');
  }

  let agg = 'count';
  let field = null;
  if (/\b(?:total|sum|sums|combined|altogether|adds? up|added up|adding up|in all|how much)\b/.test(t)) agg = 'sum';
  if (/\b(?:largest|biggest|highest|maximum|greatest|max)\b/.test(t)) agg = 'max';
  const many = /\b(?:different|distinct|separate|unique)\b((?: [a-z'’-]+){1,5})/.exec(t);
  if (many) {
    agg = 'distinct';
    const noun = many[1].split(/\b(?:that|who|which|whose|used|have|has|had|with|from|were|was|on|sent|paid|logged)\b/)[0];
    if (/\bagents?\b/.test(noun)) field = 'agent_id';
    else if (/\baccounts?\b|\bsenders?\b|\bpayers?\b/.test(noun)) field = 'account_id';
    else if (/\bdevices?\b|\bphones?\b/.test(noun)) field = 'device_id';
    else if (/\bcustomers?\b|\bpeople\b|\bpersons?\b|\busers?\b/.test(noun)) field = 'customer.id';
    t = t.replace(many[0], many[0].replace(noun, ' '));
  }

  let kinds = sorted((t.match(/‹k[A-Z]+›/g) ?? []).map((k) => k.slice(2, -1)).join(''));
  const keys = keysIn(t);
  if (!kinds && /\bpayments?\b|\bcharge[sd]?\b|\bpurchases?\b|\bused\b/.test(t) && keys.has('card')) kinds = 'C';
  if (kinds === 'L' && /\b(?:failed|fail|unsuccessful|did not work|did not succeed)\b/.test(t)) kinds = 'F';
  if (kinds === 'FL') kinds = 'F';
  return { agg, field, kinds, keys, win, inc, exc, filter };
}

function lookUp(frame) {
  const sameKey = (f) => {
    if (frame.keys.size === 0) return true;
    if (f.key === 'account' || f.key === 'customer') {
      // A customer owns exactly one account, so either word names the same key.
      return (frame.keys.has('account') || frame.keys.has('customer')) && !frame.keys.has('card') && !frame.keys.has('device')
        && !(frame.keys.has('payee') && frame.filter !== 'new' && f.agg === 'distinct');
    }
    return frame.keys.has(f.key);
  };
  const fits = FRAMES.filter((f) => f.win === frame.win && f.agg === frame.agg && f.filter === frame.filter
    && (frame.agg !== 'distinct' || f.field === frame.field)
    && (f.kinds === frame.kinds || (frame.agg === 'distinct' && frame.kinds === ''))
    && sameKey(f)
    && !(frame.inc && !f.inc) && !(frame.exc && f.inc));
  if (fits.length <= 1) return fits[0]?.name ?? null;
  if (frame.keys.size === 0) { // no key was said: the customer's own history, not the device's or the payee's
    const own = fits.filter((f) => f.key === 'account' || f.key === 'customer');
    if (own.length) return (own.find((f) => f.inc === frame.inc) ?? own[0]).name;
  }
  // Twins that differ only in "does this event count": the text says so when it does.
  const twin = fits.filter((f) => f.inc === frame.inc);
  return (twin.length ? twin : fits)[0].name;
}

// "a card payment of ‹5000 Taka› on a card whose biggest card payment ‹w30› was ‹100›": two phrases in one.
const WHOSE = /^(.*‹(?:c:|v|eq|neq|in|nin|has)[^›]*›.*?) ?\b(?:(?:on|from|with|by|to|using) )?(?:an?|the|this) (card|device|account|customer|payee)(?: account)? (whose|that|which|where) (.*)$/;

function windowed(text, lists) {
  const win = Number(/‹w(\d+)›/.exec(text)[1]);
  const ops = [...text.matchAll(OPS)].map((m) => ({ ...readOp(m, lists), at: m.index, raw: m[0] }));
  const frame = frameOf(text.replace(OPS, ' '), win);

  // "payments of ‹at most 100 Taka›": a comparison that filters what is counted.
  let filterOp = null;
  if (ops.length && (frame.agg === 'count' || frame.agg === 'distinct')) {
    const filters = ops.filter((o) => {
      const before = text.slice(0, o.at);
      return o.op !== 'is_missing' && !o.op.includes('in')
        && (o.unit === 'tk' || /(?:\bof|\bworth|\bfor|\beach|\bamounts?(?: \w+)?|\bamounting to)(?: (?:is|was|are|were|of))? $/.test(before))
        && !/\bnumber of $/.test(before);
    });
    const pick = filters.find((o) => o.unit === 'tk') ?? filters.at(-1);
    if (ops.length === 1 && pick?.unit === 'tk' && frame.agg === 'count' && frame.kinds) frame.agg = 'sum'; // "sent out ‹50000 Taka› in transfers"
    else if (pick && (ops.length > 1 || pick.unit === 'tk')) filterOp = pick;
  }
  if (filterOp) frame.filter = `${filterOp.op}:${filterOp.value}`;
  const own = ops.filter((o) => o !== filterOp);

  // "the SIM was swapped in the 60 minutes before": a point in time, not a count.
  if (own.length === 0) {
    const since = FRAMES.find((f) => f.agg === 'since' && f.kinds === frame.kinds);
    if (since) return { leaves: [leaf(since.name, { op: 'lte', value: win })], sure: false };
    return { leaves: [leaf(lookUp(frame) ?? 'undefined', { op: 'gte', value: 1 })], sure: false };
  }
  const name = lookUp(frame);
  if (/\bnot\b|\bnever\b/.test(text.replace(NEW_PAYEE, ' '))) return { leaves: own.map((o) => leaf(name ?? 'undefined', o)), sure: false };
  return { leaves: own.map((o) => leaf(name ?? 'undefined', o)), sure: own.length === 1 && (name !== null || frame.kinds !== '' || UNKNOWABLE.test(text)) };
}

const OLD_DEVICE = /\b(?:old|previous) (?:device|phone)\b|\b(?:device|phone)\b.*\bbefore (?:the|this|that) change\b/;
const NEW_DEVICE = /\bnew (?:device|phone)\b|\b(?:device|phone)\b.*\bafter (?:(?:the|this|that|latest|last) )+change\b/;
const ADDED = /\b(?:added|adding|saved|saving|registered|add)\b/;
const PAYEE = /\bpayees?\b|\bbeneficiar|\brecipient/;

/** "minutes since ..." and "the memo of the last ...". Null when the phrase is neither. */
function pointInTime(text, lists) {
  const m = OP.exec(text);
  if (!m) return null;
  const op = readOp(m, lists);
  if ([...text.matchAll(OPS)].length > 1) return null;
  const t = text.replace(OPS, ' ');
  const kinds = sorted((t.match(/‹k[A-Z]+›/g) ?? []).map((k) => k.slice(2, -1)).join(''));
  if (op.unit !== 'min' && /\bdays?\b.*\bfirst\b/.test(t)) return null; // "the days since the customer first paid the payee of this ‹kT›"
  const minutes = op.unit === 'min' || /\bminutes?\b|\bsince\b|\bhow long ago\b/.test(t);

  if (minutes && !/\bmemo\b/.test(t)) {
    if (kinds === 'N' || (ADDED.test(t) && PAYEE.test(t))) {
      return { leaves: [leaf('counterparty.mins_since_beneficiary_add', op)], sure: true };
    }
    if (!kinds) return null;
    let k = kinds;
    let sure = true;
    if (/L/.test(k)) {
      if (/\bfail|unsuccess|did not (?:work|succeed)/.test(t)) k = 'F';
      else {
        sure = /success|succeed|worked/.test(t);
        k = 'W';
      }
    }
    const f = FRAMES.find((x) => x.agg === 'since' && x.kinds === k);
    return { leaves: [leaf(f?.name ?? 'undefined', op)], sure };
  }
  if (/\bmemo\b|\bnote\b/.test(t) && LAST.test(t)) {
    const name = { T: 'f.last_memo', MT: 'f.last_out_memo' }[kinds] ?? 'undefined';
    return { leaves: [leaf(name, op)], sure: name !== 'undefined' };
  }
  if (kinds === 'P') {
    if (/\bthis ‹kP›|\b(?:this|the current) event\b/.test(t)) return { leaves: [leaf('event.method', op)], sure: true };
    return { leaves: [leaf('f.last_reset_method', op)], sure: LAST.test(t) };
  }
  if (kinds === 'D') {
    const old = /\bold device\b|\bbefore the change\b/.test(t) && !/\bto\b|\bnew\b/.test(t);
    return { leaves: [leaf(old ? 'undefined' : 'f.new_device', op)], sure: true };
  }
  if (!kinds && NEW_DEVICE.test(t) && LAST.test(t)) return { leaves: [leaf('f.new_device', op)], sure: true };
  return null;
}

// ---------------------------------------------------------- current event

const BALANCE = /\bbalance\b|\bstill spend\b|\b(?:left|remaining|available)\b|\b(?:could|can|able to|free to) (?:still )?(?:be )?sp(?:end|ent)\b|\bavailable (?:to spend|money|funds)\b|\bmoney left\b|\bto spend\b/;

// Ordered: the first line that fits names the fact.
const SUBJECTS = [
  ['event.old_device_id', OLD_DEVICE],
  ['event.new_device_id', NEW_DEVICE],
  ['txn.amount_pct_of_monthly_avg', /\bper ?cent(?:age)?\b|‹c:\w+:-?\d+:pct›|%/],
  ['account.balance', BALANCE],
  ['event.counterparty.first_seen', /\bdate\b.*\b(?:first|paid)\b/],
  ['counterparty.first_seen_days', /\bdays?\b.*\b(?:first|paid|payee)\b|\b(?:first|paid|payee)\b.*(?:\bdays?\b|:day›)|‹c:\w+:-?\d+:day›.*\b(?:first|paid|payee)\b/],
  ['event.customer.last_active_days', /\blast (?:been )?active\b|\binactive\b|\blast activity\b|\bbeen active\b|\bdormant\b|\bno activity\b|\bidle\b|\bwas active\b|\bquiet\b|\blast (?:used|touched)\b|\bactive before tonight\b/],
  ['event.customer.account_age_days', /\bopened\b|\baccount age\b|\bage of (?:the |their )?(?:customer's )?account\b|\bbeen open\b|\bold\b|\baccount (?:has )?existed\b|\bopening\b/],
  ['event.customer.avg_monthly_out', /\bmonth(?:ly)?\b/],
  ['txn.hour', /\bhour\b|\bclock\b|\bo'clock\b/],
  ['event.customer.age_band', /\bage[- ](?:band|group|range|bracket)\b|\baged?\b/],
  ['event.customer.segment', /\bsegment\b|\b(?:kind|type|category|group|class) of customer\b|\bcustomer (?:type|group|category|class)\b/],
  ['event.customer.home_geo', /\bhome\b|\busual (?:city|place|district|town)\b|\busually\b|\blives?\b|\bnormally\b/],
  ['event.merchant.country', /\bcountry\b(?!.*\b(?:remittance|came from)\b)|\bmerchant\b.*\b(?:based|located|abroad)\b/],
  ['event.merchant.category', /\bmerchant(?:'s)?\b.*\b(?:categor(?:y|ies)|sells?|kind|type|line of business)\b|\b(?:categor(?:y|ies)|kind|type)\b.*\bmerchant\b|\bwhat\b.*\bsells\b|\bselling\b/],
  ['event.merchant.id', /\bmerchant\b|\bshop\b|\bstore\b/],
  ['event.biller_category', /\bbill(?:er|s)?\b|‹kB›/],
  ['event.source_country', /\b(?:remittance|came from|abroad)\b|‹kR›/],
  ['event.source', /\bsalary\b|‹kY›/],
  ['event.method', /\bpassword\b|\breset\b/],
  ['event.entry_mode', /\bentry\b|\bentered\b|\bhow the card\b|\bcard was used\b/],
  ['event.agent_id', /\bagents?\b/],
  ['event.card_id', /\bcard\b/],
  ['event.device_id', /\bdevice\b|\bphone\b/],
  ['event.memo', /\bmemo\b|\bnote\b|\bwrote\b|\bwritten\b|\bmessage\b/],
  ['event.counterparty.account_id', /\baccount (?:(?:that|which) (?:is|was) )?(?:being paid|paid|receiving)\b|\b(?:go|goes|going|went|sent|paid) (?:in)?to (?:the )?account\b/],
  ['event.account_id', /\b(?:customer's|sender's|own|sending|paying|source) (?:own )?account\b|\bfrom (?:the )?account\b/],
  ['event.beneficiary.bank', /\b(?:saved|added|beneficiary)\b.*\bbank\b/],
  ['event.beneficiary.name', /\b(?:saved|added|beneficiary)\b.*\bname\b/],
  ['event.beneficiary.account_id', /\b(?:saved|added|beneficiary)\b/],
  ['event.counterparty.bank', /\b(?:payee|recipient|receiv\w+)(?:'s)?\b.*\bbank\b|\bbank\b.*\b(?:payee|recipient|receiv\w+|money goes|paid)\b|\bbank\b/],
  ['event.counterparty.name', /\b(?:payee|recipient|receiver)(?:'s)?\b.*\b(?:name|named|called)\b|\bname\b/],
  ['event.counterparty.account_id', /\bpayee\b|\brecipient\b|\breceiver\b|\breceiving account\b/],
  ['event.rail', /\brail\b/],
  ['event.ref_seq', /\bverdict\b.*\babout\b/],
  ['event.verdict', /\bverdict\b/],
  ['event.type', /\b(?:event|payment|transaction) type\b|\b(?:type|kind) of (?:event|payment|transaction)\b/],
  ['event.amount', /\bamounts?\b|\btaka\b|:tk›|\bworth\b|\bsize\b/],
  ['event.geo', /\bcity\b|\bplace\b|\bdistrict\b|\blocation\b|\bwhere\b|\b(?:made|done|sent|taken|happened|comes?|came|initiated) (?:in|from|at)\b|^ ?(?:from|in|at) ?$/],
  ['event.account_id', /\baccount\b/],
  ['event.customer.id', /\bcustomer\b/],
];

const OLD_PAYEE = /\b(?:(?:(?:the|this|that) )?(?:customer|account|sender|they) (?:(?:has|have|had) )?(?:already )?(?:paid|sent money to) (?:(?:this|the|that|same) )*(?:payee|person|recipient|one|account|them)(?: (?:before|already|previously|in the past|at least once))+|(?:to |with )?(?:a |an |the |this |someone |that )?(?:payee|person|recipient|account)?(?: (?:that|who|whom|which))?(?: (?:the|this|that))?(?: (?:customer|account|sender|they))?(?: (?:has|have|had|is|are|was))?(?: (?:already|been|paid|at least once|before))* (?:already (?:been )?paid|paid (?:already|before|previously|in the past|at least once))(?: (?:by (?:the|this) customer|to|this|the|that|payee|person|before|already|in the past))*|(?:payee )?(?:is )?not (?:a |brand )?new\b(?: payee| to (?:the|this) customer)?|not a first[- ]time payee)\b/;
const IS_NEW_WORD = /\b(?:payee|recipient|beneficiary)\b[^‹]*\bnew\b(?: (?:to|for) (?:the|this) customer)?/;
const FRAUDSTER = /(?:\b(?:the|this|a|an|to|whose|who|that|whom) )*(?:\b(?:payee|recipient|bank's analysts|analysts|bank|account)\b[^‹¤]*?)?(?:\bconfirmed\b(?:[^‹]*?\b(?:fraudsters?|fraud|fraudulent)\b)?|\bfraudsters?\b)(?: (?:by (?:the )?(?:bank's )?analysts?|account|payee|tonight|already|earlier))*/;
const HOME = /(?:\b(?:the|this|a|an|it|whether|event|payment|transaction|‹k[A-Z]+›|is|was|being|made|done|sent|comes?|came|coming|happens?|happened|happening|taking|takes|took|place|taken|in|from|at|exactly|same|as|city|geo|location|where)\b ?)*(?:\b(?:customer's|their|his|her|customer)\b )?(?:own )?(?:\b(?:home|usual)\b)(?: (?:city|district|place|town|area|location))?/;
const AWAY = /\b(?:(?:somewhere|anywhere|a (?:city|place)) )?(?:(?:something|somewhere|anywhere|a (?:city|place)) )?(?:other than|away from|outside(?: of)?|different from|not (?:\w+ ){0,3}?(?:in|from|at|the|exactly|their)|elsewhere|far from)\b/;

const NUMERIC_OPS = new Set(['gt', 'gte', 'lt', 'lte']);
const NUMBERS = new Set(['txn.amount_pct_of_monthly_avg', 'account.balance', 'counterparty.first_seen_days', 'txn.hour', 'event.amount',
  'event.customer.last_active_days', 'event.customer.account_age_days', 'event.customer.avg_monthly_out', 'event.ref_seq']);

const flip = (o) => (typeof o.value === 'boolean' ? { ...o, value: !o.value } : o);

function currentEvent(text, lists, values) {
  let t = ` ${text} `.replace(/(‹v\d+›) (‹k[A-Z]+›)/g, '$2 $1');
  const leaves = [];
  // Talk of counts or totals without a window: the phrase was cut short.
  let sure = !/\b(?:total|altogether|in all|combined|sum|largest|biggest|highest|different|distinct|(?:number of|how many)(?! (?:days|minutes))|times)\b|:times›/.test(t);

  // Yes/no facts. They carry their own value unless one is said ("whether ... is true").
  const yesNo = (fact, polarity, phrase) => {
    const at = phrase.index + phrase[0].length;
    const after = t.slice(at);
    const said = /^ ?(?:is |are )?‹(?:eq|neq|in|nin|miss)\d*›/.exec(after);
    let o = { op: 'eq', value: polarity };
    if (said) {
      o = readOp(OP.exec(said[0]), lists);
      if (!polarity) o = flip(o);
    }
    t = `${t.slice(0, phrase.index)} ${said ? after.slice(said[0].length) : after}`;
    leaves.push(leaf(fact, o));
  };
  let m;
  if (!/\bdays?\b|:day›|\bdate\b/.test(t)) {
    if ((m = NEW_PAYEE.exec(t))) yesNo('counterparty.is_new', true, m);
    else if ((m = OLD_PAYEE.exec(t))) yesNo('counterparty.is_new', false, m);
    else if ((m = IS_NEW_WORD.exec(t))) yesNo('counterparty.is_new', true, m);
  }
  if (/\bconfirmed\b|\bfraudster/.test(t) && (m = FRAUDSTER.exec(t))) {
    const no = /\b(?:not|never|no one|nobody|isn't|hasn't|unconfirmed)\b/.test(t.slice(0, m.index + m[0].length)) && !/\bwhether\b/.test(t);
    yesNo('counterparty.confirmed_fraud', !no, m);
    if (no) t = t.replace(/\bnot\b|\bnever\b/, ' ');
  }
  if (/\b(?:home|usual)\b/.test(t) && !/\bmonth/.test(t) && !hasText(t, lists) && (m = HOME.exec(t))) {
    const no = AWAY.test(t.slice(0, m.index + m[0].length)) && !/\bwhether\b/.test(t);
    const a = no ? AWAY.exec(t) : null;
    if (a && a.index < m.index) m = Object.assign([t.slice(a.index, m.index + m[0].length)], { index: a.index });
    yesNo('txn.geo_is_home', !no, m);
  }
  if ((m = /\bwhether (?:(?:the|this) )?‹k[LW]›(?: (?:worked|succeeded|was successful))?/.exec(t))) yesNo('event.success', true, m);
  else if ((m = /\b(?:the|this) ‹kL› (?:worked|succeeded|was successful)\b/.exec(t))) yesNo('event.success', true, m);
  else if ((m = /\b(?:the|this) ‹kL› (?:failed|did not (?:work|succeed)|was (?:not successful|unsuccessful))\b/.exec(t))) yesNo('event.success', false, m);

  // What kind of event this is: "it is a transfer", "for card payments".
  const TYPE_IS = /(?:\b(?:it|this|the (?:event|payment|transaction|current event)|event|that|type|kind)\b )?(?:(?:is|being|are|(?:must|should|has to|have to) be) )?(?:(something other than|anything other than|other than|neither|not|none of(?: these)?:?) )?(?:(?:either|one of|any of|any|an?|the|these:?|for|on|by|via|through|some) )*‹k([A-Z]+)›/;
  m = TYPE_IS.exec(t);
  if (m && (/\b(?:it|this|event|payment|transaction|type|kind)\b.*‹k/.test(m[0]) || /^ *(?:an?|for|on|any|the)? ?‹k/.test(t) || m[1])
    && !/\b(?:on|of|in|for|by|with) (?:this|the|that) ‹k/.test(t.slice(0, m.index + m[0].length))
    && !(leaves.length === 0 && OP.test(t.slice(m.index + m[0].length)) && /^ *(?:the )?‹k[A-Z]+›/.test(t))) {
    const types = [...new Set([...m[2]].map((c) => TYPE[c]))];
    const node = types.length === 1 ? { fact: 'event.type', op: m[1] ? 'neq' : 'eq', value: types[0] }
      : { fact: 'event.type', op: m[1] ? 'not_in' : 'in', value: types };
    // "whether this is a ‹kT› to a new payee" names one fact. Transfers are part of what
    // that fact means, not a condition of their own: it can be missing on other events.
    const named = leaves[0] && /\bwhether\b[^‹]*‹kT›/.test(text)
      && (leaves[0].fact.startsWith('counterparty.') || leaves[0].op === 'is_missing');
    if (!named) leaves.unshift(node);
    t = `${t.slice(0, m.index)} ${t.slice(m.index + m[0].length)}`;
    t = t.replace(/‹k[A-Z]+›/g, ' ');
    if (/^ *of ‹c/.test(t)) t = ` amount ${t}`;
  }

  // Everything that still has an operator: words before it (or after it) name the fact.
  const ops = [...t.matchAll(OPS)];
  let from = 0;
  ops.forEach((o, i) => {
    const op = readOp(o, lists);
    const end = i + 1 < ops.length ? ops[i + 1].index : t.length;
    const before = t.slice(from, o.index);
    const after = t.slice(o.index + o[0].length, end);
    const words = /[a-z]{3}/.test(before.replace(/\b(?:is|are|was|were|the|and|an?|it|of)\b/g, '')) ? before : `${before} ${after}`;
    from = o.index + o[0].length;
    const vals = Array.isArray(op.value) ? op.value : [op.value];
    const context = `${words} ${o[0]}`;
    let fact = enumOf(vals);
    if (fact && /\bmerchant|\bmemo|\bname|\bcity|\bcountry/.test(words)) fact = null;
    const wide = `${before} ${o[0]} ${after}`;
    fact ??= UNKNOWABLE.test(wide) || /(?<!\bsequence )\b(?:number of|how many) (?!days|minutes)/.test(words) ? 'undefined' : null;
    if ((op.unit === 'tk' || op.unit === '') && /^ (?:taka )?(?:a|per|each|every) month\b/.test(after)) fact ??= 'event.customer.avg_monthly_out';
    if (op.unit === 'day' && /\baccount\b|\bcustomer\b/.test(wide) && /\bold\b|\bopen/.test(wide)) fact ??= 'event.customer.account_age_days';
    // "has ‹less than 5000 Taka› left to spend": the words after a sum of Taka can name it too.
    if (op.unit === 'tk' && !/\bamounts?\b/.test(words) && BALANCE.test(after)) fact ??= 'account.balance';
    const able = NUMERIC_OPS.has(op.op) ? SUBJECTS.filter(([f]) => NUMBERS.has(f)) : SUBJECTS;
    fact ??= able.find(([, re]) => re.test(context))?.[0] ?? able.find(([, re]) => re.test(wide))?.[0] ?? null;
    if (!fact && op.unit === '' && leaves.length === 0 && /\b(?:it|this|payment|transaction)\b|^\s*of\b/.test(words)) fact = 'event.amount';
    if (!fact && op.unit === 'tk') fact = 'event.amount';
    if (fact === 'event.counterparty.account_id' && vals.every((v) => typeof v === 'string' && !/^[A-Z]+-/.test(v)) && vals.length) {
      fact = vals.some((v) => /bank/i.test(v)) ? 'event.counterparty.bank' : 'event.counterparty.name'; // "the payee is at ..."
    }
    if (!fact && leaves[0]?.fact === 'event.type' && leaves[0].value === 'BILL_PAY' && vals.every((v) => typeof v === 'string')) fact = 'event.biller_category';
    if (fact === 'event.merchant.id' && /\bin $/.test(before) && vals.every((v) => /^[A-Z]{2}$/.test(v))) fact = 'event.merchant.country'; // 'a merchant in "IN"'
    if (!fact) sure = false;
    leaves.push(leaf(fact ?? 'undefined', op));
    t = t.slice(0, o.index) + ' '.repeat(o[0].length) + t.slice(o.index + o[0].length);
  });

  // Bare enum words: "an elderly customer", "sent by RTGS", "an online card payment".
  for (const v of t.matchAll(/(?:\bnot (?:\w+ )?)?‹v(\d+)›/g)) {
    const { value } = values[Number(v[1])];
    const fact = enumOf([value]);
    if (fact) leaves.push({ fact, op: /^not/.test(v[0]) ? 'neq' : 'eq', value });
    else sure = false;
  }
  if (/\bnot\b|\bnever\b|\bno\b/.test(t.replace(/\bnot (?:been )?(?:active|used)\b|\bno activity\b/, ' '))) sure = false; // a negation nobody used
  return { leaves, sure: sure && leaves.length > 0 };
}

/** Does the phrase compare with a text that is not an enum word? */
function hasText(t, lists) {
  return [...t.matchAll(/‹(?:eq|neq|in|nin|has)(\d+)›/g)].some((m) => lists[Number(m[1])].some((v) => typeof v === 'string'));
}

// ---------------------------------------------------------------- entry

/**
 * Reads one phrase.
 * @param prev fact of the phrase before, for "... and less than 9000"
 * @returns {{leaves: object[], sure: boolean}} no leaves when nothing was recognised
 */
export function readPhrase(text, { lists, values }, prev = null) {
  const cut = /‹w\d+›/.test(text) && WHOSE.exec(text);
  if (cut && !/‹w\d+›/.test(cut[1]) && OP.test(cut[4])) {
    const [, head, owner, , rest] = cut;
    const a = readPhrase(head, { lists, values }, prev);
    const b = readPhrase(`the same ${owner}'s ${rest}`, { lists, values });
    if (a.sure && b.sure) return { leaves: [...a.leaves, ...b.leaves], sure: true };
  }
  if (/‹w\d+›/.test(text)) return windowed(text, lists);
  const bare = text.replace(/\b(?:is|are|was|were|it|also|at the same time|still|but|the|taka|minutes?|ago|be|must|that)\b/g, ' ').trim();
  if (prev && new RegExp(`^${OP.source}$`).test(bare)) {
    const o = readOp(OP.exec(bare), lists);
    const own = enumOf(Array.isArray(o.value) ? o.value : [o.value]);
    // "the latest device change was to "D-5" and it was ‹20 minutes ago›": the same event, but its time.
    const about = FRAMES.find((f) => f.name === prev);
    const since = o.unit === 'min' && about?.agg === 'last' && FRAMES.find((f) => f.agg === 'since' && f.kinds === about.kinds);
    return { leaves: [leaf(own ?? (since ? since.name : prev), o)], sure: true };
  }
  const point = pointInTime(text, lists);
  if (point) return point;

  // "a customer whose SIM was swapped ‹60 minutes ago› sends ‹50000 Taka›"
  const ops = [...text.matchAll(OPS)];
  for (let i = 0; i + 1 < ops.length; i++) {
    const cut = ops[i].index + ops[i][0].length + (/^ (?:ago|earlier|before)\b/.exec(text.slice(ops[i].index + ops[i][0].length))?.[0].length ?? 0);
    const head = pointInTime(text.slice(0, cut), lists);
    if (!head) continue;
    const rest = readPhrase(text.slice(cut), { lists, values });
    return { leaves: [...head.leaves, ...rest.leaves], sure: head.sure && rest.sure };
  }
  return currentEvent(text, lists, values);
}

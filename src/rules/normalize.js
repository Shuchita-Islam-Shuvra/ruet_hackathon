// Step 1 of reading a rule: turn the free wording into a short, regular string.
//
// Everything that may hide an "and", an "or" or a comma that is NOT part of the
// condition's structure is replaced by one token:
//
//   ‹v3›            a literal value (quoted text, number with a named type, enum word)
//   ‹kTMCB›         event kinds, e.g. "transfers, MFS cash-outs, card payments or bill payments"
//   ‹c:gte:60:min›  a comparison with a number, and its unit
//   ‹w10›           "in the 10 minutes before this one"
//   ‹inc› / ‹exc›   the current event counts / does not count
//   ‹miss›          "is missing or null"
//   ‹in3› ‹nin3›    "is one of ..." / "is none of ..."    (3 = index of the list)
//   ‹has3›          "contains any of these, ignoring case: ..."
//   ‹eq3› ‹neq3›    "is equal to ..." / "is something other than ..."
//   ‹not›           "it is not the case that"
//
// After this step the only commas, "and"s and "or"s left are structure.

const SEGMENTS = {
  STUDENT: /\bstudents?\b/g,
  SALARIED: /\bsalaried\b/g,
  BUSINESS: /\bbusiness(?:es)?\b/g,
  ELDERLY: /\belderly\b/g,
  EXPAT_FAMILY: /\bexpat(?:riate)?[ _-]famil(?:y|ies)\b/g,
  GENERAL: /\bgeneral\b/g,
};
const RAILS = { NPSB: /\bnpsb\b/g, BEFTN: /\bbeftn\b/g, RTGS: /\brtgs\b/g, INTERNAL: /\binternal\b/g };
const ENTRY = { POS: /\bpos\b|\bpoints?[- ]of[- ]sale\b/g, ONLINE: /\bonline\b/g };
const VERDICTS = { LEGIT: /\blegit(?:imate)?\b/g, FRAUD: /(?<=\bverdicts?\b[^.;:]{0,60}?)\bfraud\b(?! reason)/g };
const FRAUD_VERDICT = /\b(?:(?:there (?:was|is|has been|had been)|(?:the )?(?:bank's )?analysts? (?:(?:has|have|had|already) )*(?:gave|given|returned|reached|issued)) )?(?:an? |the )?(?:analysts?'? )?fraud verdict (?:on|for|about|against) (?:an? |any |some )?(?:(?:earlier|previous|past) )?transfers? to (?:(?:this|the|that|same) )+payee\b/g;

const MIN = '(?:minutes?|mins?)';
const N = '(-?\\d+)';
const UNIT = `(?: ?(?:bangladeshi )?(taka|tk|bdt|${MIN}|days?|hours?|percent|per cent|%|times?|years?))?`;
const unitOf = (u) => {
  if (!u) return '';
  if (/^(taka|tk|bdt)$/.test(u)) return 'tk';
  if (/^min/.test(u)) return 'min';
  if (/^day/.test(u)) return 'day';
  if (/^(per|%)/.test(u)) return 'pct';
  if (/^time/.test(u)) return 'times';
  return u.replace(/s$/, '');
};

// Event kinds. F = failed login, W = login that worked, the rest are event types.
// A captured group ("by the same customer") is kept: it names the key.
const KINDS = [
  ['F', /\b(?:failed|unsuccessful|failing|rejected) (?:attempts? (?:to log ?in|at logging in)|(?:log|sign)[- ]?in(?:s| attempts?| tries)?|attempts? to sign in)\b/g],
  ['F', /\b(?:failed|fails|fail|unable|failing) to (?:log|sign) ?in\b/g],
  ['F', /\b(?:log|sign)[- ]?in failures?\b/g],
  ['F', /\b(?:log|sign)[- ]?in(?:s| attempts?)?( (?:by|on|from|with) [a-z' ]{3,30}?)? (?:that|which) (?:(?:has|have) )?(?:failed|did not (?:work|succeed)|didn't (?:work|succeed)|were (?:unsuccessful|not successful)|was (?:unsuccessful|not successful))\b/g],
  ['W', /\b(?:successful|succeeding|working) (?:log|sign)[- ]?in(?:s| attempts?)?\b/g],
  ['W', /\b(?:successfully|last successfully) (?:logged|signed) in\b/g],
  ['W', /\b(?:logged|signed) in (?:successfully|with success)\b/g],
  ['W', /\b(?:log|sign)[- ]?in(?:s| attempts?)?( (?:by|on|from|with) [a-z' ]{3,30}?)? (?:that|which) (?:(?:has|have) )?(?:worked|succeeded|(?:was|were) successful)\b/g],
  ['S', /\bsim(?:[- ]card)?(?: (?:was|got|has been|had been|is|were))?(?: (?:last|most recently|latest|recently))? (?:swapped|replaced|changed|swap(?:s)?|replacements?|changes?)\b/g],
  ['S', /\b(?:swapped|replaced|changed|swap of|replacement of) (?:the|their|his|her|this)? ?(?:customer's )?sim(?:[- ]card)?\b/g],
  ['P', /\bpassword[- ]resets?\b/g],
  ['P', /\bpassword (?:was|got|has been|had been|is)(?: (?:last|most recently))? reset\b/g],
  ['P', /\b(?:reset|resetting) (?:the|their|this|his|her)? ?(?:customer's |account )?password\b/g],
  ['P', /\b(?:that|this|the|latest|last) reset\b/g],
  ['S', /\b(?:that|this|the|latest|last) swap\b/g],
  ['D', /\bdevice[- ](?:changes?|switch(?:es)?)\b/g],
  ['D', /\bchanges? of device\b/g],
  ['D', /\bdevice (?:(?:that|which) )?(?:(?:the|this|that) )?(?:customer|they|account) (?:(?:has|have|was|had|most recently|last|latest) )*(?:changed|moved|switched|swapped)(?: (?:the|their) account)? (?:on)?to\b/g],
  ['D', /\bdevice (?:was|got|has been|had been|is) (?:last |most recently |recently )?(?:changed|switched|replaced|swapped)\b/g],
  ['D', /\b(?:last |most recently )?(?:changed|switched|swapped) (?:the |their |his |her )?(?:devices?|phones?)\b/g],
  ['D', /\bmoved (?:the |their |this )?accounts? (?:from (?:an|the|their) old device )?(?:on)?to a(?:nother| new| different)? ?(?:device|one)\b/g],
  ['D', /\b(?:moved|switched|changed) (?:over )?to a(?:nother| new| different) (?:device|phone)\b/g],
  ['N', /\bbeneficiary[- ]adds?\b/g],
  ['T', /\b(?:money |bank |fund |outgoing )?transfers?\b/g],
  ['M', /\b(?:mfs |mobile(?: financial services?| money| banking)? |agent )?cash(?:[- ]?outs?\b|ed out\b)/g],
  ['M', /\bmfs (?:cash )?withdrawals?\b/g],
  ['C', /\bcard (?:payments?|purchases?|transactions?|charges?)\b/g],
  ['B', /\bbill[- ](?:payments?|pays?)\b/g],
  ['B', /\b(?:bills(?: (?:were )?paid)?|paid bills|pa(?:id|ying) (?:a )?bills?)\b/g],
  ['Y', /\bsalary (?:credits?|payments?)\b/g],
  ['R', /\b(?:incoming )?remittances?\b/g],
  ['V', /\banalyst verdicts?\b/g],
  ['L', /\b(?:log|sign)[- ]?ins?(?: attempts?)?\b/g],
  ['L', /\b(?:logged|logging|signed|signing) in(?:to)?\b/g],
];

const K = '‹k([A-Z]+)›';
const THIS = `(?:(?:this|the current|the present|that|the) (?:very )?(?:one|event|payment|transaction|‹k[A-Z]+›|moment|(?:bank )?withdrawal)|it|now)(?: (?:itself|happened|was made|took place))?`;

/** @returns {{text: string, values: any[], lists: any[][]}} */
export function normalize(source) {
  const values = [];
  const lists = [];
  const value = (type, v) => `‹v${values.push({ type, value: v }) - 1}›`;
  const scalar = (token) => values[Number(/‹v(\d+)›/.exec(token)[1])].value;

  let s = source.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/[ \s]+/g, ' ');
  s = s.replace(/"([^"]*)"/g, (_, q) => value('text', q));
  s = s.toLowerCase();

  // Harmless variants first.
  s = s.replace(/[—–]/g, (d, i) => (/\d\s?$/.test(s.slice(0, i)) && /^\s?\d/.test(s.slice(i + 1)) ? '-' : ' , '))
    .replace(/\band\/or\b/g, 'or')
    .replace(/\bcan not\b|\bcannot\b/g, 'can not')
    .replace(/\bit's\b|\bit’s\b/g, 'it is').replace(/\bthat's\b/g, 'that is').replace(/\bthere's\b/g, 'there is')
    .replace(/\bisn't\b/g, 'is not').replace(/\bhasn't\b/g, 'has not').replace(/\bwasn't\b/g, 'was not')
    .replace(/\bhaven't\b/g, 'have not').replace(/\bthey've\b/g, 'they have').replace(/\bdoesn't\b/g, 'does not')
    .replace(/\bthey're\b/g, 'they are').replace(/\baren't\b/g, 'are not').replace(/\bdidn't\b/g, 'did not')
    .replace(/\b(was|were|is|has|have|had|been)(?: (?:also|just|recently|then))+\b/g, '$1')
    .replace(/\b(?:(?:calendar|whole|full|complete)[ -])+(?=(?:days?|minutes?|mins?)\b)/g, '')
    .replace(/\b(city|town|place) (?:or|and) (?:district|area|city|town)\b/g, 'city')
    .replace(/\b(gas|electricity|water)[, ]+(?:or )?(?:gas|electricity|water)[^()]*?(?=\))/g, '');

  // Empty groups say what they give ("which is always true").
  const GIVES = '(?:,? ?\\(?(?:which|that|and that|so (?:it|this))(?: is| gives| means)? (?:always|never) (?:true|false|matches|holds)\\)?)?';
  const CONDITIONS = '(?: (?:list|group|set))(?: of (?:conditions?|checks?|things|tests|statements))(?: (?:is|are))?(?: (?:met|true))?(?: holds?)?';
  s = s.replace(new RegExp(`\\b(?:all|every one|each one)(?: of)? an empty${CONDITIONS}${GIVES}`, 'g'), '‹none:all›')
    .replace(new RegExp(`\\b(?:(?:at least )?one|any(?: one)?|either)(?: of)? an empty${CONDITIONS}${GIVES}`, 'g'), '‹none:any›');

  s = s.replace(/\b(?:(?:it|this) (?:is|would be|will be) )?the first time (?:(?:that|ever) )?(?:the|this) customer (?:(?:has|is|ever) )*(?:pays?|paid|paying|sends? money to) (?:them|(?:this|the|that) (?:payee|person|account)|it)\b/g, 'the payee is new');

  // The table's own words for a confirmed fraudster.
  s = s.replace(FRAUD_VERDICT, 'the payee is a confirmed fraudster');

  // Literals whose type is named: the number 1, the string "7000", the boolean true.
  s = s.replace(/\bthe (?:whole )?(?:number|integer|numeric value) (-?\d+)(?! or (?:more|less|fewer))/g, (_, n) => value('number', Number(n)))
    .replace(/\bthe (?:string|text|word|words|phrase|literal|exact text) (‹v\d+›)/g, '$1')
    .replace(/\b(?:the )?(?:boolean(?: value)? )(true|false)\b/g, '$1');

  // Age bands, before "60 or more" becomes a comparison.
  s = s.replace(/\b(18|26|36|46) ?(?:-|to) ?(25|35|45|59)\b/g, (m, a, b) => {
    const band = `${a}-${b}`;
    return ['18-25', '26-35', '36-45', '46-59'].includes(band) ? value('age', band) : m;
  });
  s = s.replace(/\b60 ?\+/g, () => value('age', '60+'));
  s = s.replace(/\b(aged?|age band(?: is| of)?|years old|ages) (?:at least 60|60 (?:years )?(?:or|and) (?:more|older|above|over))(?: years(?: old)?)?\b/g,
    (_, w) => `${w} ${value('age', '60+')}`);
  s = s.replace(/\b60 years (?:old )?or (?:more|older)\b/g, () => value('age', '60+'));

  // Enum words.
  for (const [table, type] of [[SEGMENTS, 'segment'], [RAILS, 'rail'], [ENTRY, 'entry'], [VERDICTS, 'verdict']]) {
    for (const [word, re] of Object.entries(table)) s = s.replace(re, () => value(type, word));
  }

  // "any one of these is true", "it is true that": about the condition, not a value.
  s = s.replace(/\b(these|those|following|things?|conditions?|statements?|them|both|all|it|checks?|points?|signs?|facts?|true)((?: (?!whether|equal)[a-z]+){0,4}?) (is|are|be|being|comes?|turns? out) ((?:all |both |also )?)true\b/g, '$1$2 $3 $4met');

  // Negation over a whole group.
  s = s.replace(/\b(?:it (?:is|must|should) not (?:be )?(?:the case|true)(?: that)?|it is false that|not the case that)\b/g, '‹not›');

  // Event kinds, then lists of kinds.
  for (const [kind, re] of KINDS) s = s.replace(re, (_, kept) => `‹k${kind}›${typeof kept === 'string' ? kept : ''}`);
  s = s.replace(/\blog in or (?:to )?(?:send|make|do) (?:an? )?‹kT›/g, '‹kLT›')
    .replace(/\blog in or (?:to )?(?:transfer|send) money\b/g, '‹kLT›');
  const join = new RegExp(`${K}(?:,? (?:or|and) |, )(?:(?:the|an?|any|made|sent|did|had|doing|making|sending|a) )*${K}(?=[^a-z]|$)`);
  for (let m; (m = join.exec(s));) {
    s = s.slice(0, m.index) + `‹k${m[1]}${m[2]}›` + s.slice(m.index + m[0].length);
  }
  // "the event is one of these: a transfer, an MFS cash-out"
  s = s.replace(/\b(is|are|be|being) (?:(not any|none|neither)|any|one|either)(?: one)?(?: of)?(?: (?:these|the following|those))?(?: (?:kinds?|types?|events?|payments?|two|three))*(?: of (?:events?|payments?))?:? (?:an? |the )?(‹k[A-Z]+›)/g,
    (_, be, no, k) => `${be} ${no ? 'not ' : ''}a ${k}`);
  // "outgoing payments (transfers, ... or bill payments)" is one kind of thing.
  s = s.replace(new RegExp(`\\b(?:outgoing |other |earlier )*payments?(?: out)? ?[(,:]? ?(?:(?:that is|meaning|i\\.e\\.|counting|namely|whether|any|all|of|an?|the|either|including)[ ,]+)*(‹k(?=[A-Z]*T)(?=[A-Z]*M)(?=[A-Z]*C)(?=[A-Z]*B)[A-Z]{4}›)(?: alike)?\\)?`, 'g'), '$1');
  s = s.replace(/\((‹k[A-Z]+›)\)/g, '$1');

  // Comparisons with a number. "no more than" must come before "more than".
  const cmp = (op, n, unit, rest = '') => `‹c:${op}:${n}:${unitOf(unit)}›${rest}`;
  const ago = '( ago| old| earlier| before)?';
  const C = [
    ['gte', `(?:greater|more) than or equal to ${N}${UNIT}`],
    ['lte', `(?:less|fewer|lower|smaller) than or equal to ${N}${UNIT}`],
    ['lte', `(?:no|not) (?:more|greater|higher|larger|later|longer|bigger) than ${N}${UNIT}`],
    ['gte', `(?:no|not) (?:less|fewer|lower|smaller|earlier) than ${N}${UNIT}`],
    ['gte', `(?:at least|a minimum of|at a minimum) ${N}${UNIT}`],
    ['lte', `(?:at most|a maximum of|at the most) ${N}${UNIT}`],
    ['gt', `(?:more|greater|higher|larger|later|longer|bigger|older) than ${N}${UNIT}`],
    ['lt', `(?:less|fewer|lower|smaller|earlier|shorter) than ${N}${UNIT}`],
  ];
  for (const [op, body] of C) {
    s = s.replace(new RegExp(`\\b${body}(?![\\w›])`, 'g'), (_, n, unit) => cmp(op, n, unit));
  }
  const more = '(?:more|greater|higher|later|longer|older|larger|bigger)';
  const less = '(?:less|fewer|lower|earlier|sooner|smaller|shorter)';
  for (const [op, word] of [['gte', more], ['lte', less]]) {
    s = s.replace(new RegExp(`(?<![\\w:›-])${N}${UNIT}${ago},? or ${word}\\b(?! than)${UNIT}`, 'g'),
      (_, n, unit, tail, unit2) => cmp(op, n, unit ?? unit2, tail ?? ''));
  }

  // Windows, and whether this event counts.
  s = s.replace(new RegExp(`\\bup to and including ${THIS}`, 'g'), 'before this one ‹inc›')
    .replace(/[,(]* ?\b(?:plus|together with|along with) (?:this|the current) (?:one|event|payment|transaction|‹k[A-Z]+›)(?: itself)?\)?/g, ' ‹inc› ')
    .replace(new RegExp(`[,(]* ?\\b(?:not counting|not including|excluding|without counting|leaving out|but not|except)(?: the)? ${THIS}\\)?`, 'g'), ' ‹exc› ')
    .replace(new RegExp(`[,(]* ?\\b(?:(?:and )?(?:also )?(?:counting|including|count|include|with) )${THIS}(?: (?:too|as well|included|counted|also|in))*\\)?`, 'g'), ' ‹inc› ')
    .replace(new RegExp(`[,(]* ?(?:and )?${THIS} (?:is |being )?(?:also )?(?:counts?|counted|included|not counted|not included|excluded|does not count|itself counts?)(?: (?:too|as well|if it qualifies))*\\)?`, 'g'),
      (m) => (/\bnot\b|exclud/.test(m) ? ' ‹exc› ' : ' ‹inc› '))
    .replace(/[,(]* ?\b(?:with )?both ends(?: of (?:the|that) window)?(?: (?:being |are )?(?:included|counted))?\)?/g, ' ');
  s = s.replace(new RegExp(
    `(?:\\b(?:in|during|within|over|across|for|inside|from|of|through|throughout)\\b )?(?:\\bthe |\\ba )?(?:\\b(?:last|past|previous|preceding|prior|final|latest) )?(?<![\\w:-])(\\d+)(?: |-)${MIN}(?:'s?)?(?: (?:window|period|stretch|span))?(?: (?:right |just |immediately |directly |that )?(?:before|leading up to|led up to|prior to|preceding|up to|ahead of|until|ending (?:with|at|in)|come before|came before)(?: ${THIS})?)?(?! (?:ago|since|have|had|has|or|old|earlier|passed|after))`,
    'g'), (_, n) => `‹w${n}›`);

  // "missing or null"
  s = s.replace(/\b(?:(?:is|are|was|were|being|has) )?(?:either )?(?:missing|null|absent|not present)(?: or (?:is )?(?:null|missing|absent))\b/g, '‹miss›')
    .replace(/\b(?:is|are|was|were|be) (?:missing|absent)\b/g, '‹miss›');

  // Lists of values.
  const ITEM = '(?:(?:the|an?) )*(?:‹v\\d+›|(?<![\\w:-])-?\\d+(?![\\w:])|\\btrue\\b|\\bfalse\\b|\\bnull\\b)(?: (?:customers?|famil(?:y|ies)|segments?|bands?|people|‹k[CT]›))?';
  const SEP = '(?:,? (?:or|and) |, |; )';
  const parseItem = (item) => {
    const v = /‹v\d+›/.exec(item);
    if (v) return scalar(v[0]);
    if (/\btrue\b/.test(item)) return true;
    if (/\bfalse\b/.test(item)) return false;
    if (/\bnull\b/.test(item)) return null;
    return Number(/-?\d+/.exec(item)[0]);
  };
  const listOf = (text) => lists.push((text.match(new RegExp(ITEM, 'g')) ?? []).map(parseItem)) - 1;
  const OF = '(?: of)?(?: (?:these|the following|those|this list|the))?(?: (?:\\d+(?= (?!or\\b|and\\b)[a-z]|:)|one|two|three|four|five|six|seven|eight|nine|ten))?(?: (?!is\\b|are\\b)[a-z]+){0,3}?(?:,? (?:ignoring|regardless of|whatever the|no matter the|in any|without regard to) (?:upper (?:or|and) lower )?(?:letter )?case(?: differences)?)?,? ?:? ?';
  const ITEMS = `(${ITEM}(?:${SEP}${ITEM})*)`;
  const TRAIL = ',? ?\\(?(?:ignoring|regardless of|whatever the|no matter the) (?:upper (?:or|and) lower )?(?:letter )?case\\)?';

  // Empty lists say what they give ("which is never true").
  const EMPTY = '(?:an|the) empty list(?: of (?:values|words|strings|texts|items|things|entries))?(?:,? ?\\(?(?:which|that|and that|so (?:it|this))(?: is| gives| means)? (?:always|never) (?:true|false|matches|holds)\\)?)?';
  s = s.replace(new RegExp(`\\b(?:is |are )?(?:not (?:one|any)|none)(?: of)? ${EMPTY}`, 'g'), () => `‹nin${lists.push([]) - 1}›`)
    .replace(new RegExp(`\\b(?:contains?|includes?|mentions?|containing) (?:any|one|at least one)(?: of)? ${EMPTY}`, 'g'), () => `‹has${lists.push([]) - 1}›`)
    .replace(new RegExp(`\\b(?:is |are )?(?:one|any)(?: of)? ${EMPTY}`, 'g'), () => `‹in${lists.push([]) - 1}›`);

  s = s.replace(new RegExp(`\\b(?:contains?|includes?|mentions?|containing|including|mentioning|has|having)\\b(?: \\(?(?:ignoring|regardless of) (?:letter )?case\\)?,?)? (?:any(?: one)?|at least (?:one|1)|one(?: or more)?)${OF}${ITEMS}(?:${TRAIL})?`, 'g'),
    (_, items) => `‹has${listOf(items)}›`);
  s = s.replace(new RegExp(`\\b(?:contains?|containing|includes?|mentions?)\\b(?: (?:the (?:word|text)))? ${ITEMS}(?:${TRAIL})?`, 'g'),
    (_, items) => `‹has${listOf(items)}›`);
  s = s.replace(new RegExp(`\\b(?:(?:is|are|was|were|being|falls in|belongs to) )?(?:none|neither|not (?:any )?one|not any|not in)\\b${OF}${ITEMS}`, 'g'),
    (_, items) => `‹nin${listOf(items)}›`);
  s = s.replace(new RegExp(`\\b(?:(?:is|are|was|were|being|in|falls in|belongs to) )?(?:any )?(?:either )?\\bone\\b${OF}${ITEMS}`, 'g'),
    (_, items) => `‹in${listOf(items)}›`);

  // "by NPSB or BEFTN": enum words joined by "or" are a list too.
  s = s.replace(/(?:\b(?:is|are) )?(?:\b(?:either|an?|the) )*‹v\d+›(?:(?: (?:customers?|ones?|people|persons?|age bands?|bands?|segments?|rails?))?(?:, | or |, or )(?:an? |the )?‹v\d+›)+/g, (m) => {
    const items = [...m.matchAll(/‹v(\d+)›/g)].map((x) => values[Number(x[1])]);
    const same = items.every((x) => x.type === items[0].type && x.type !== 'text' && x.type !== 'number');
    return same && / or /.test(m) ? `‹in${lists.push(items.map((x) => x.value)) - 1}›` : m;
  });

  // Single values.
  const ONE = '((?:‹v\\d+›|(?<![\\w:-])-?\\d+(?![\\w:])|\\btrue\\b|\\bfalse\\b|\\bnull\\b))';
  const single = (op) => (_, item) => `‹${op}${lists.push([parseItem(item)]) - 1}›`;
  s = s.replace(new RegExp(`\\b(?:(?:is|are|was|were|being) )?(?:not equal to|not exactly|(?:something|anything|someone|a value|some value) other than|(?:other|different) (?:than|from)|not the same as|does not equal|do not equal|not)(?: (?:the|an?))? ${ONE}`, 'g'), single('neq'));
  s = s.replace(new RegExp(`\\b(?:(?:is|are|was|were|being|comes? to|stands? at) )?(?:exactly equal to|equal to|equals?|equalling|exactly|the same as|set to|precisely)(?: (?:the|an?))? ${ONE}`, 'g'), single('eq'));
  s = s.replace(new RegExp(`\\b(?:is|are|was|were|being|be)(?: (?:the|an?))? ((?:‹v\\d+›|(?<![\\w:-])-?\\d+(?![\\w:])|\\btrue\\b|\\bfalse\\b|\\bnull\\b))(?= ?(?:$|[,;.):]|and\\b|or\\b|then\\b|taka\\b|minutes?\\b|while\\b|but\\b|percent\\b|days?\\b))`, 'g'), single('eq'));

  // 'sent from "Dhaka"', 'a "GROCERY" merchant': a quoted text on its own.
  s = s.replace(/(\bnot (?:[a-z]+ ){0,4})?‹v(\d+)›/g, (m, no, i) => {
    if (values[Number(i)].type !== 'text') return m;
    return `${no ? no.slice(4) : ''}‹${no ? 'neq' : 'eq'}${lists.push([values[Number(i)].value]) - 1}›`;
  });

  // "in the 10 minutes before this one, counting this one, is 3 or more"
  s = s.replace(/ +/g, ' ').replace(/(‹(?:w\d+|inc|exc)›) ?, (?=(?:is|are|was|were|has|have|comes?|adds?|reach(?:es)?|totals?|stands?|equals?|amounts? to|‹(?:c:|in\d|nin|eq|neq|miss))(?:\b|[:\d]))/g, '$1 ');
  return { text: s.trim(), values, lists };
}

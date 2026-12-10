// Step 2 of reading a rule: find the outcome (decision, reason, freeze, stop)
// and cut it out, so that only the condition is left.

const HOLE = ' ¤ ';

const DECISIONS = [
  ['APPROVE', /\bapprov(?:e|es|ed|al|ing)\b/],
  ['HOLD', /\b(?:hold|holds|held|holding)\b/],
  ['DECLINE', /\bdeclin(?:e|es|ed|ing)\b/],
];
const REASONS = [
  ['ACCOUNT_TAKEOVER', /\baccount[- ]take[- ]?over\b/],
  ['MULE_ACTIVITY', /\bmule[- ]activity\b/],
  ['SOCIAL_ENGINEERING_SCAM', /\bsocial[- ]engineering(?: scam)?\b/],
  ['CARD_TESTING', /\bcard[- ]testing\b/],
  ['DORMANT_REACTIVATION', /\bdormant[- ](?:account )?reactivation\b/],
  ['NONE', /\bno (?:fraud )?reason\b|\bwithout (?:a|any) (?:fraud )?reason\b/],
];
const DECISION_WORD = '(?:approv(?:e|es|ed|al|ing)|hold|holds|held|holding|declin(?:e|es|ed|ing))';
const REASON_WORD = '(?:account[- ]take[- ]?over|mule[- ]activity|social[- ]engineering(?: scam)?|card[- ]testing|dormant[- ](?:account )?reactivation|(?:no|without (?:a|any)) (?:fraud )?reason)';
const IF = '(?:if|when|whenever|where|once|because|provided|as long as)';

const LEAD = '(?:(?:and|but|then|so|also|just|please|simply|we|you|i|the desk|should|shall|must|need to|needs to|has to|have to|want to|will|would|it|this|that|the (?:payment|event|transaction|‹k[A-Z]+›)|is|are|be|to|gets?|being|go ahead and|the answer is(?: to)?|the (?:outcome|decision|result) is(?: to)?)\\b,? )*';

const DECISION_WITH_REASON = new RegExp(`\\b${LEAD}${DECISION_WORD}\\b(?:(?!\\b${IF}\\b)[^.;:¤‹]){0,90}?\\b${REASON_WORD}\\b`, 'g');
const DECISION_ALONE = new RegExp(`\\b${LEAD}${DECISION_WORD}\\b(?: (?:it|this|them|that|the (?:payment|event|transaction|‹k[A-Z]+›)))?(?: for (?:the )?(?:analysts?|bank's analysts|review)(?: to [a-z ]{2,30})?)?`, 'g');
const REASON_ALONE = new RegExp(`(?:\\b(?:and|it|this|treat|treating|treated|mark|marked|record|recorded|call|label|labelled|as|with|for|under|the|a|an|fraud|reason|is|being|of)\\b:? )*\\b${REASON_WORD}\\b(?: (?:as|is) the reason)?`, 'g');
const FREEZE = /(?:\b(?:and|then|also|but|while|with|please|as well as)\b,? )*\b(?:(?:freeze|freezes|freezing|frozen)\b(?: up)?(?: (?:the|their|that|this|its|his|her)\b)?(?: (?:customer's|source|sending|sender's|whole))* accounts?|(?:the|their|that|this|its) (?:(?:customer's|source|sending|sender's) )?accounts? (?:(?:is|are|gets?|must be|should be|to be|being|also|then|has to be|will be) )*(?:frozen|freeze))\b(?: (?:too|as well|at once|immediately|on the spot|right away))*/g;
const STOP_YES = /(?:\b(?:and|then|also|but|so|while|with|please|after that|from there|at that point)\b,? )*\b(?:(?:don't|do not|never|without|not|no need to|there is no need to|must not|should not|stop) (?:go(?:ing)? on (?:to|and) )?(?:bother(?:ing)? )?(?:to )?(?:check|checking|checks|look at|looking at|evaluate|evaluating|run|running)[^.;:¤‹]{0,20}?\b(?:further|more|other|later|remaining|additional)\b(?: rules?)?|no (?:further|more|other|later|additional) rules? [^.;:,¤‹]{0,20}?(?:check|checked|checking|evaluated)|(?:any )?further rules? (?:are|is|must be|should be|need) (?:not|never)(?: be)? (?:checked|checking))\b(?: (?:after (?:it|this|that)(?: one)?|from there|once (?:it|this|that)(?: rule)? matches|at all|beyond (?:it|this|that)(?: one)?|for (?:it|this|that)(?: (?:one|event|payment))?))*/g;
const STOP_NO = /(?:\b(?:and|then|also|but|so|while|with|please|after that|from there|either way|still|just|afterwards)\b,? )*\b(?:(?:keep|keeps|kept|keeping|continue|continues|continuing|carry on|carrying on|go on|going on|still|then|and|but)\b (?:on )?(?:with |to |by )?check(?:ing|s)?(?: on| through| with)? (?:all )?(?:the )?(?:rest|others?|remaining|further|later|next)\b(?: (?:of|ones?|rules?|the|them|further))*|(?:the )?(?:rest|other rules|remaining rules)(?: of the rules)? (?:(?:is|are|still|should|must|get|gets|be|being|to|also|then) )*(?:checked|checking))\b(?: (?:too|as well|after (?:it|this|that)(?: one)?|anyway))*/g;

/** Remarks that only point back at the condition: "once that matches", "in that case". */
const POINTER = /(?:^|(?<=[,.;:¤] ?)|\b(?:and|but) )(?:(?:if|when|whenever|once|where|as soon as|should|in case|after) (?:(?:that|this|it|all|both|any|either|these|those|of|the|three|two|four|five|conditions?|rule|things?|one|happens|so|everything|every) ?)+(?:(?:is|are|has|have|does|do|been|come|comes|rule|turn|turns|out|to|be) )*(?:so|true|met|hold|holds|happens?|happened|match|matches|matched|applies|apply|the case|together|fits?|satisfied|line up|lines up)?|if so|if yes|then|when so|in (?:that|this|such a|such|those|these) (?:cases?|event|situations?)|for (?:those|these|that|such cases)|that is (?:it|all))(?= ?(?:[,.;¤]|$))/g;

const first = (table, text) => {
  let best = null;
  for (const [name, re] of table) {
    const m = re.exec(text);
    if (m && (!best || m.index < best.at)) best = { name, at: m.index };
  }
  return best?.name ?? null;
};

/**
 * @returns {{then: object, stop: boolean, parts: string[], sure: boolean} | null}
 */
export function splitOutcome(text) {
  let s = text;
  let stop = null;
  let freeze = false;
  let sure = true;

  s = s.replace(STOP_YES, () => { stop = true; return HOLE; });
  s = s.replace(STOP_NO, () => { if (stop !== null) sure = false; stop ??= false; return HOLE; });
  s = s.replace(FREEZE, () => { freeze = true; return HOLE; });

  let decision = null;
  let reason = null;
  s = s.replace(DECISION_WITH_REASON, (m) => {
    if (decision) return m;
    decision = first(DECISIONS, m);
    reason = first(REASONS, m);
    return HOLE;
  });
  if (!decision) {
    s = s.replace(DECISION_ALONE, (m) => {
      if (decision) return m;
      decision = first(DECISIONS, m);
      return HOLE;
    });
    s = s.replace(REASON_ALONE, (m) => {
      if (reason) return m;
      reason = first(REASONS, m);
      return HOLE;
    });
  }
  if (!decision) return null;
  if (reason === null || stop === null) sure = false;

  // What is left: the condition, holes, and words that tie them together.
  s = ` ${s} `.replace(/ +/g, ' ');
  for (let before = ''; before !== s;) {
    before = s;
    s = s.replace(POINTER, ' ').replace(/ +/g, ' ');
  }
  const parts = s.split('¤').map(trimGlue);
  // "A card payment is declined when ...": the subject is part of the condition.
  const conditions = [];
  let header = '';
  for (const part of parts) {
    if (/‹/.test(part)) {
      const about = /^(?:(?:for|on|any|an?|every|each|all|the) )*((?:‹v\d+› )?‹k[A-Z]+›)$/.exec(part);
      conditions.push(about ? `it is a ${about[1]}` : header + part);
      header = '';
    } else if (/\b(?:these|following|things?|conditions?)\b/.test(part)) {
      header = `${part}: `; // "If any one of these is true, hold it ...: A; B; or C"
    } else if (/\bpaid\b|\bpayee|\b(?:home|usual)\b|\bfraudster/.test(part)) {
      conditions.push(header + part); // a yes/no fact has no token of its own
      header = '';
    } else if (part.split(' ').length > 4) {
      sure = false;
    }
  }

  return {
    then: { decision, reason: reason ?? 'NONE', freeze: freeze && decision === 'DECLINE' },
    stop: stop ?? false,
    parts: conditions,
    sure: sure && conditions.length > 0,
  };
}

const HEAD = /^(?:[,.;: ]+|(?:and|but|then|so|if|when|whenever|where|once|provided(?: that)?|as long as|in case|for|only|every time|any time|anytime|each time|this applies|do (?:this|that|so)|that is|the rule (?:applies|matches|is)|it applies|applies|matches|here is the (?:rule|pattern|check)|should it be that|do it|suppose(?: that)?|given that|as soon as|on|look for(?: this)?|watch for(?: this)?)\b[,:]? )/;
const TAIL = /(?:[,.;: ]+|\b(?:and|but|then|so|we|it|you|please|just|this|if|when|should be|to be|must be|is|be|gets?)[,:]? *)$/;

function trimGlue(part) {
  let p = part.trim();
  for (let before = ''; before !== p;) {
    before = p;
    p = p.replace(HEAD, '').replace(TAIL, '').trim();
  }
  return p;
}

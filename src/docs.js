// API documentation: the OpenAPI document and the Swagger UI page that shows it.
//
// Read-only and separate from the engine: nothing here is used by POST /decide.
// test/docs.test.js plays the example night against the service and compares the
// fields with validate.js, so a change there that is missing here fails a test.

// ---------------------------------------------------------------- schemas

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const string = (description, example) => ({ type: 'string', description, example });
const integer = (description, example, minimum) => ({ type: 'integer', description, example, minimum });
const choice = (description, ...values) => ({ type: 'string', enum: values, description });
const timestamp = (description) => ({
  type: 'string',
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\+06:00$',
  description,
  example: '2026-12-10T22:00:00+06:00',
});
const object = (properties, notRequired = []) => ({
  type: 'object',
  required: Object.keys(properties).filter((k) => !notRequired.includes(k)),
  properties,
});

const account = string('The customer\'s account. Must be one of `config.accounts`.', 'A-1');
const amount = integer('Whole Taka.', 2000, 1);
const device = string('The device used.', 'D-1');
const geo = string('City or district where the event was made.', 'Rajshahi');
const memo = { ...string('Free text by the customer. May be absent or null.', 'rent'), nullable: true };
const customer = ref('Customer');
const money = { customer, account_id: account, amount };

/** The fields of every event type, besides the envelope. */
const EVENTS = {
  SESSION_START: ['Opens a night. Always seq 1.', { config: ref('SessionConfig') }],
  SESSION_END: ['Closes a night.', {}],
  RULES_UPDATE: ['Replaces the whole ruleset for the events that follow.', { rules: ref('Ruleset') }],
  LOGIN: ['A login attempt.', {
    customer, device_id: device, geo, success: { type: 'boolean', description: 'Whether the login succeeded.' },
  }],
  DEVICE_CHANGE: ['The customer moved to another device.', {
    customer, old_device_id: string('Device before.', 'D-1'), new_device_id: string('Device after.', 'D-2'),
  }],
  SIM_SWAP: ['The customer\'s SIM was replaced.', { customer }],
  PASSWORD_RESET: ['The password was reset.', {
    customer, device_id: device, method: string('How it was reset.', 'SMS_OTP'),
  }],
  BENEFICIARY_ADD: ['A payee was saved.', { customer, beneficiary: ref('Beneficiary') }],
  ANALYST_VERDICT: ['An analyst decides about an earlier event.', {
    ref_seq: integer('The seq of the event the verdict is about.', 6, 1),
    verdict: choice('FRAUD releases an open hold, LEGIT captures it.', 'FRAUD', 'LEGIT'),
  }],
  SALARY_CREDIT: ['Money in: a salary.', { ...money, source: string('Who paid the salary.', 'Padma Textiles') }],
  REMITTANCE_IN: ['Money in: a remittance.', { ...money, source_country: string('Where it came from.', 'MY') }],
  TRANSFER: ['Money out: a transfer.', {
    ...money,
    rail: choice('On INTERNAL the payee is another account of the night.', 'NPSB', 'BEFTN', 'RTGS', 'INTERNAL'),
    device_id: device,
    geo,
    counterparty: ref('Counterparty'),
    memo,
  }],
  MFS_CASHOUT: ['Money out: a cash-out at an MFS agent.', { ...money, agent_id: string('The agent.', 'AG-7'), geo, memo }],
  CARD_TXN: ['Money out: a card payment.', {
    ...money,
    card_id: string('The card used.', 'K-1'),
    merchant: ref('Merchant'),
    entry_mode: choice('How the card was used.', 'ONLINE', 'POS'),
  }],
  BILL_PAY: ['Money out: a bill.', { ...money, biller_category: string('What kind of bill.', 'ELECTRICITY') }],
};

const decision = (description, ...extra) => choice(description, 'APPROVE', 'HOLD', 'DECLINE', ...extra);
const FAMILIES = [
  'ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING', 'DORMANT_REACTIVATION', 'NONE',
];

const schemas = {
  Event: {
    description: 'One event of a night. `type` says which fields it has. Fields that are not documented are ignored.',
    oneOf: Object.keys(EVENTS).map(ref),
    discriminator: {
      propertyName: 'type',
      mapping: Object.fromEntries(Object.keys(EVENTS).map((t) => [t, ref(t).$ref])),
    },
  },
  ...Object.fromEntries(Object.entries(EVENTS).map(([type, [description, fields]]) => [type, {
    description,
    ...object({
      session_id: string('The night this event belongs to. Nights are fully isolated.', 'DEMO'),
      seq: type === 'SESSION_START'
        ? { type: 'integer', enum: [1], description: 'Always 1.' }
        : integer('Place of the event in its night.', 2, 1),
      type: { type: 'string', enum: [type] },
      ts: timestamp('When the event happened, Bangladesh time.'),
      received_at: timestamp('When the bank received it. Not used for any decision.'),
      ...fields,
    }, ['memo']),
  }])),

  Customer: object({
    id: string('Customer identifier.', 'C-1'),
    segment: choice('Customer segment.', 'STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'),
    age_band: choice('Age band.', '18-25', '26-35', '36-45', '46-59', '60+'),
    account_age_days: integer('Days since the account was opened.', 900, 0),
    last_active_days: integer('Days since the last activity before tonight.', 2, 0),
    avg_monthly_out: integer('Average monthly outgoing Taka.', 30000, 0),
    home_geo: string('The usual city or district.', 'Rajshahi'),
  }),
  Counterparty: object({
    account_id: string('The payee\'s account.', 'X-9'),
    bank: string('The payee\'s bank.', 'Delta Bank'),
    name: string('The payee\'s name.', 'Karim Store'),
    first_seen: {
      type: 'string',
      format: 'date',
      nullable: true,
      description: 'When this customer first paid this payee, or null if never. The key itself is required.',
      example: null,
    },
  }),
  Beneficiary: object({
    account_id: string('The account that was added.', 'X-9'),
    bank: string('Its bank.', 'Delta Bank'),
    name: string('Its name.', 'Karim Store'),
  }),
  Merchant: object({
    id: string('The merchant.', 'M-1'),
    category: string('What it sells.', 'GROCERY'),
    country: string('Its country.', 'BD'),
  }),
  SessionConfig: object({
    night_start: timestamp('Start of the simulated night.'),
    night_end: timestamp('End of the simulated night.'),
    hold_capacity_per_hour: integer('How many holds the analysts can take per hour.', 5, 0),
    gap_timeout_ms: integer('How long to wait for a missing event.', 1500, 0),
    accounts: { type: 'array', items: ref('Account') },
    rules: ref('Ruleset'),
  }),
  Account: object({
    account_id: string('Account of the night.', 'A-1'),
    customer_id: string('Its owner.', 'C-1'),
    balance: integer('Opening balance in Taka.', 100000),
  }),
  Ruleset: object({
    version: string('Name of the ruleset, for logs only.', 'R-1'),
    default: object({ decision: decision('Used when no rule matches.'), reason: choice('Its reason.', ...FAMILIES) }),
    rules: { type: 'array', items: ref('Rule') },
  }),
  Rule: object({
    id: string('Echoed in `matched_rules`.', 'R-ATO'),
    priority: integer('Lower runs first. Ties are broken by id.', 10),
    enabled: { type: 'boolean', description: 'false skips the rule.' },
    text: string('The whole rule in spoken English: condition, outcome and whether to stop.',
      'If the amount is 50000 Taka or more, hold it as mule activity and keep checking the rest.'),
  }),

  Decision: {
    ...object({
      decision: decision('ACK for every event that is not a money event.', 'ACK'),
      reason_codes: {
        type: 'array',
        items: choice('A fraud family or a system code.', ...FAMILIES, 'ACCOUNT_FROZEN', 'INSUFFICIENT_FUNDS', 'HOLD_CAPACITY_EXCEEDED'),
      },
      matched_rules: { type: 'array', items: { type: 'string' }, description: 'Rule ids in evaluation order.' },
      actions: {
        type: 'array',
        items: object({ type: choice('The action.', 'FREEZE'), account_id: string('The frozen account.', 'A-1') }),
      },
      balance_after: integer('Available balance after this event. Money events only.', 98000),
      facts: {
        type: 'object',
        additionalProperties: true,
        description: 'Every feature and built-in fact the live rules read, null when missing. Money events only.',
      },
      explanation: string('Why this decision was made. Money events only.'),
    }, ['balance_after', 'facts', 'explanation']),
  },
  Error: object({ error: string('The error code.', 'MISSING_FIELD') }),
};

// ----------------------------------------------------------- example night

const who = (n) => ({
  id: `C-${n}`, segment: 'SALARIED', age_band: '26-35', account_age_days: 900, last_active_days: 2,
  avg_monthly_out: 30000, home_geo: 'Rajshahi',
});
const rulesets = {
  first: {
    version: 'R-1',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [{
      id: 'R-MULE', priority: 20, enabled: true,
      text: 'If the amount is 50000 Taka or more, hold it as mule activity and keep checking the rest.',
    }],
  },
  second: {
    version: 'R-2',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [{
      id: 'R-ATO', priority: 10, enabled: true,
      text: 'If both the customer\'s SIM was swapped 60 minutes ago or less and it\'s a transfer to a payee they have never '
        + 'paid before, decline it as an account takeover, freeze the account, and don\'t check any further rules.',
    }, {
      id: 'R-MULE', priority: 20, enabled: true,
      text: 'If the amount is 50000 Taka or more, hold it as mule activity and keep checking the rest.',
    }],
  },
};
const me = { customer: who(1), account_id: 'A-1' };
const here = { device_id: 'D-1', geo: 'Rajshahi' };
const payee = (account_id, name, first_seen = null) => ({ account_id, bank: 'Delta Bank', name, first_seen });

// [type, what the service answers, fields]; the place in the list is the seq.
const NIGHT = [
  ['SESSION_START', 'ACK', {
    config: {
      night_start: '2026-12-10T22:00:00+06:00', night_end: '2026-12-11T04:00:00+06:00',
      hold_capacity_per_hour: 5, gap_timeout_ms: 1500,
      accounts: [
        { account_id: 'A-1', customer_id: 'C-1', balance: 100000 },
        { account_id: 'A-2', customer_id: 'C-2', balance: 5000 },
      ],
      rules: rulesets.first,
    },
  }],
  ['LOGIN', 'ACK', { customer: who(1), ...here, success: true }],
  ['SALARY_CREDIT', 'APPROVE, balance 130000', { ...me, amount: 30000, source: 'Padma Textiles' }],
  ['TRANSFER', 'APPROVE, balance 128000', {
    ...me, amount: 2000, rail: 'INTERNAL', ...here, memo: 'rent',
    counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'Rahim', first_seen: '2025-01-15' },
  }],
  ['BENEFICIARY_ADD', 'ACK', { customer: who(1), beneficiary: { account_id: 'X-9', bank: 'Delta Bank', name: 'Karim Store' } }],
  ['TRANSFER', 'HOLD by R-MULE, balance 68000', {
    ...me, amount: 60000, rail: 'NPSB', ...here, counterparty: payee('X-9', 'Karim Store'), memo: null,
  }],
  ['ANALYST_VERDICT', 'ACK, the 60000 of seq 6 come back', { ref_seq: 6, verdict: 'FRAUD' }],
  ['RULES_UPDATE', 'ACK', { rules: rulesets.second }],
  ['CARD_TXN', 'APPROVE, balance 127500', {
    ...me, amount: 500, card_id: 'K-1', merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, entry_mode: 'POS',
  }],
  ['BILL_PAY', 'APPROVE, balance 126000', { ...me, amount: 1500, biller_category: 'ELECTRICITY' }],
  ['REMITTANCE_IN', 'APPROVE, balance 136000', { ...me, amount: 10000, source_country: 'MY' }],
  ['MFS_CASHOUT', 'APPROVE, balance 133000', { ...me, amount: 3000, agent_id: 'AG-7', geo: 'Rajshahi', memo: null }],
  ['PASSWORD_RESET', 'ACK', { customer: who(1), device_id: 'D-2', method: 'SMS_OTP' }],
  ['DEVICE_CHANGE', 'ACK', { customer: who(1), old_device_id: 'D-1', new_device_id: 'D-2' }],
  ['SIM_SWAP', 'ACK', { customer: who(1) }],
  ['TRANSFER', 'DECLINE by R-ATO and FREEZE, balance 133000', {
    ...me, amount: 20000, rail: 'NPSB', device_id: 'D-2', geo: 'Dhaka', counterparty: payee('X-77', 'Unknown'), memo: null,
  }],
  ['BILL_PAY', 'DECLINE, ACCOUNT_FROZEN', { ...me, amount: 100, biller_category: 'INTERNET' }],
  ['SESSION_END', 'ACK', {}],
];

/** The example night as Swagger examples: {name: {summary, value}}, in seq order. */
export const EXAMPLES = Object.fromEntries(NIGHT.map(([type, answer, fields], i) => {
  const seq = i + 1;
  const ts = `2026-12-10T22:${String(i * 2).padStart(2, '0')}:00+06:00`;
  return [`seq_${seq}`, {
    summary: `seq ${seq}: ${type} (${answer})`,
    value: { session_id: 'DEMO', seq, type, ts, received_at: ts, ...fields },
  }];
}));

/** Real answers of the example night, by seq. */
export const ANSWERS = {
  1: { decision: 'ACK', reason_codes: ['NONE'], matched_rules: [], actions: [] },
  4: {
    decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [], balance_after: 128000, facts: {},
    explanation: 'APPROVE by default, no rule matched (NONE); facts: none read.',
  },
  6: {
    decision: 'HOLD', reason_codes: ['MULE_ACTIVITY'], matched_rules: ['R-MULE'], actions: [], balance_after: 68000, facts: {},
    explanation: 'HOLD by R-MULE (MULE_ACTIVITY); facts: none read.',
  },
  16: {
    decision: 'DECLINE', reason_codes: ['ACCOUNT_TAKEOVER'], matched_rules: ['R-ATO'],
    actions: [{ type: 'FREEZE', account_id: 'A-1' }], balance_after: 133000,
    facts: { 'f.mins_since_sim_swap': 2, 'counterparty.is_new': true },
    explanation: 'DECLINE by R-ATO (ACCOUNT_TAKEOVER); facts: f.mins_since_sim_swap=2, counterparty.is_new=true.',
  },
};

// --------------------------------------------------------------- document

const json = (schema, examples) => ({ 'application/json': { schema, examples } });
const error = (description, codes) => ({
  description,
  content: json(ref('Error'), Object.fromEntries(Object.entries(codes).map(([code, summary]) => [
    code, { summary: `${code}: ${summary}`, value: { error: code } },
  ]))),
});

export const OPENAPI = {
  openapi: '3.0.3',
  info: {
    title: 'Night Watch',
    version: '1.0.0',
    description: [
      'The real-time rule engine of Byte City Bank. One session is one simulated night; every event of it is sent to',
      '`POST /decide` and gets its decision in the same response.',
      '',
      '**Try it:** open `POST /decide`, press *Try it out*, and send the examples **in seq order, starting with seq 1**.',
      'Each load of this page uses a new `session_id`, so reload to start a fresh night.',
      '',
      '- Skip a seq, and the next event waits `gap_timeout_ms` (1.5 s). The skipped one is then answered `409 STALE_SEQ`.',
      '- Send the same event twice, and you get the first answer again.',
      '- Change an event you already sent, and you get `409 PAYLOAD_MISMATCH`.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This service' }],
  paths: {
    '/health': {
      get: {
        summary: 'Is the service up?',
        operationId: 'health',
        tags: ['Endpoints'],
        responses: {
          200: {
            description: 'The service is up.',
            content: json(object({ status: string('Always `ok`.', 'ok') })),
          },
        },
      },
    },
    '/decide': {
      post: {
        summary: 'Send one event, get its decision',
        operationId: 'decide',
        tags: ['Endpoints'],
        requestBody: { required: true, content: json(ref('Event'), EXAMPLES) },
        responses: {
          200: {
            description: 'The decision.',
            content: json(ref('Decision'), {
              ack: { summary: 'Not a money event', value: ANSWERS[1] },
              approve: { summary: 'Approved', value: ANSWERS[4] },
              hold: { summary: 'Held by a rule', value: ANSWERS[6] },
              decline: { summary: 'Declined, account frozen', value: ANSWERS[16] },
            }),
          },
          400: error('The event is invalid. It changes nothing and does not take its seq\'s turn.', {
            MALFORMED_JSON: 'the body is not a JSON object',
            MISSING_FIELD: 'a required field is absent or null',
            INVALID_FIELD: 'a field has a wrong type or an impossible value',
            UNKNOWN_TYPE: 'type is not an event type',
            UNKNOWN_SESSION: 'the session had no SESSION_START',
            UNKNOWN_ACCOUNT: 'the account is not in config.accounts',
          }),
          409: error('The event does not fit the night any more.', {
            PAYLOAD_MISMATCH: 'this seq arrived before with another payload',
            STALE_SEQ: 'the night has already moved past this seq',
          }),
          422: error('SESSION_START and RULES_UPDATE only. The event does take its seq\'s turn.', {
            COMPILATION_FAILED: 'a spoken rule could not be read',
          }),
        },
      },
    },
  },
  components: { schemas },
};

// Swagger UI (Apache-2.0) comes from a CDN, pinned to one version and checked by hash.
const CDN = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0';

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Night Watch API</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${CDN}/swagger-ui.css" crossorigin="anonymous"
  integrity="sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc">
<style>body { margin: 0 } .fallback { font: 16px/1.5 system-ui, sans-serif; padding: 2rem }</style>
</head>
<body>
<div id="ui"><p class="fallback">Loading. If nothing appears, Swagger UI could not be reached;
the plain document is at <a href="/openapi.json">/openapi.json</a>.</p></div>
<script src="${CDN}/swagger-ui-bundle.js" crossorigin="anonymous"
  integrity="sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+"></script>
<script>
fetch('/openapi.json').then((r) => r.json()).then((spec) => {
  // A new night for every page load, so visitors never meet in the same session.
  const session = 'DEMO-' + Math.random().toString(36).slice(2, 10);
  const examples = spec.paths['/decide'].post.requestBody.content['application/json'].examples;
  for (const e of Object.values(examples)) e.value.session_id = session;
  SwaggerUIBundle({ spec, dom_id: '#ui', docExpansion: 'full', defaultModelsExpandDepth: 0, validatorUrl: null });
});
</script>
</body>
</html>
`;

/** Documentation pages by path: {type, text}. Built once, at start. */
export const DOCS = new Map([
  ['/openapi.json', { type: 'application/json; charset=utf-8', text: JSON.stringify(OPENAPI) }],
  ['/docs', { type: 'text/html; charset=utf-8', text: PAGE }],
]);

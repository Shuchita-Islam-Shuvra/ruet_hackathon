// Request validation and sanitising (Problem Statement sections 7 and 8.4).
//
// Every event type is described by a small schema. Validation first looks for
// missing fields, then for invalid ones, and returns a *clean* copy that holds
// only the documented fields of that type. Undocumented fields are ignored, so
// they can never leak into a fact.

export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function realDate(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const str = (v) => typeof v === 'string';
const bool = (v) => typeof v === 'boolean';
const positive = (v) => isInt(v) && v > 0;
const nonNegative = (v) => isInt(v) && v >= 0;
const oneOf = (...values) => (v) => values.includes(v);
const timestamp = (v) => {
  const m = str(v) && TS.exec(v);
  return !!m && realDate(+m[1], +m[2], +m[3]) && +m[4] < 24 && +m[5] < 60 && +m[6] < 60;
};
const date = (v) => {
  const m = str(v) && DATE.exec(v);
  return !!m && realDate(+m[1], +m[2], +m[3]);
};

// Field modifiers.
const optional = (check) => ({ check, optional: true }); // absent or null is fine
const nullable = (check) => ({ check, nullable: true }); // the key must exist, null is fine
const block = (fields) => ({ fields });
const list = (fields) => ({ list: fields });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ruleset = { check: isObject }; // rulesets are always well-formed (Rule Language 1.1)

const customer = block({
  id: str,
  segment: oneOf('STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'),
  age_band: oneOf('18-25', '26-35', '36-45', '46-59', '60+'),
  account_age_days: nonNegative,
  last_active_days: nonNegative,
  avg_monthly_out: nonNegative,
  home_geo: str,
});

const money = { customer, account_id: str, amount: positive };

export const EVENT_TYPES = {
  SESSION_START: {
    config: block({
      night_start: timestamp,
      night_end: timestamp,
      hold_capacity_per_hour: nonNegative,
      gap_timeout_ms: nonNegative,
      accounts: list({ account_id: str, customer_id: str, balance: isInt }),
      rules: ruleset,
    }),
  },
  SESSION_END: {},
  RULES_UPDATE: { rules: ruleset },
  LOGIN: { customer, device_id: str, geo: str, success: bool },
  DEVICE_CHANGE: { customer, old_device_id: str, new_device_id: str },
  SIM_SWAP: { customer },
  PASSWORD_RESET: { customer, device_id: str, method: str },
  BENEFICIARY_ADD: { customer, beneficiary: block({ account_id: str, bank: str, name: str }) },
  ANALYST_VERDICT: { ref_seq: positive, verdict: oneOf('FRAUD', 'LEGIT') },
  SALARY_CREDIT: { ...money, source: str },
  REMITTANCE_IN: { ...money, source_country: str },
  TRANSFER: {
    ...money,
    rail: oneOf('NPSB', 'BEFTN', 'RTGS', 'INTERNAL'),
    device_id: str,
    geo: str,
    counterparty: block({ account_id: str, bank: str, name: str, first_seen: nullable(date) }),
    memo: optional(str),
  },
  MFS_CASHOUT: { ...money, agent_id: str, geo: str, memo: optional(str) },
  CARD_TXN: {
    ...money,
    card_id: str,
    merchant: block({ id: str, category: str, country: str }),
    entry_mode: oneOf('ONLINE', 'POS'),
  },
  BILL_PAY: { ...money, biller_category: str },
};

export const MONEY_IN = new Set(['SALARY_CREDIT', 'REMITTANCE_IN']);
export const MONEY_OUT = new Set(['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY']);

const ENVELOPE = { session_id: str, seq: positive, type: str, ts: timestamp, received_at: timestamp };

const normal = (spec) => (typeof spec === 'function' ? { check: spec } : spec);
const read = (obj, name) => (Object.hasOwn(obj, name) ? obj[name] : undefined);

/** True if any required field is absent or null, at any depth. */
function hasMissing(value, fields) {
  for (const [name, raw] of Object.entries(fields)) {
    const spec = normal(raw);
    const v = read(value, name);
    if (v === undefined || v === null) {
      if (spec.optional || (spec.nullable && v === null)) continue;
      return true;
    }
    if (spec.fields && isObject(v) && hasMissing(v, spec.fields)) return true;
    if (spec.list && Array.isArray(v) && v.some((x) => isObject(x) && hasMissing(x, spec.list))) return true;
  }
  return false;
}

/** Copies the documented fields, throwing INVALID_FIELD on a wrong type or value. */
function clean(value, fields) {
  if (!isObject(value)) throw new ApiError(400, 'INVALID_FIELD');
  const out = {};
  for (const [name, raw] of Object.entries(fields)) {
    const spec = normal(raw);
    const v = read(value, name);
    if (v === undefined || v === null) {
      out[name] = null;
    } else if (spec.fields) {
      out[name] = clean(v, spec.fields);
    } else if (spec.list) {
      if (!Array.isArray(v)) throw new ApiError(400, 'INVALID_FIELD');
      out[name] = v.map((x) => clean(x, spec.list));
    } else {
      if (!spec.check(v)) throw new ApiError(400, 'INVALID_FIELD');
      out[name] = v;
    }
  }
  return out;
}

/** Parses the raw body and checks everything that does not need the session. */
export function parseEvent(raw) {
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'MALFORMED_JSON');
  }
  if (!isObject(body)) throw new ApiError(400, 'MALFORMED_JSON');

  const type = read(body, 'type') ?? null;
  if (type !== null && !(str(type) && Object.hasOwn(EVENT_TYPES, type))) throw new ApiError(400, 'UNKNOWN_TYPE');
  if (type === null) throw new ApiError(400, 'MISSING_FIELD');

  const fields = { ...ENVELOPE, ...EVENT_TYPES[type] };
  if (hasMissing(body, fields)) throw new ApiError(400, 'MISSING_FIELD');
  const event = clean(body, fields);
  if (type === 'SESSION_START' && event.seq !== 1) throw new ApiError(400, 'INVALID_FIELD');
  return event;
}

/** Checks the accounts an event names against the night's account list. */
export function checkAccounts(event, accounts) {
  if (event.account_id === undefined) return;
  if (!accounts.has(event.account_id)) throw new ApiError(400, 'UNKNOWN_ACCOUNT');
  if (event.rail === 'INTERNAL' && !accounts.has(event.counterparty.account_id)) {
    throw new ApiError(400, 'UNKNOWN_ACCOUNT');
  }
}

/** Equal texts mean "the same payload". A second delivery may carry its own received_at. */
export function fingerprint({ received_at: _, ...payload }) {
  return stable(payload);
}

/** JSON with sorted keys. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Facts and features (Rule Language sections 1.5, 1.6 and the keyword table).
// Every function returns null for a missing value.

import { MONEY_OUT } from './validate.js';

const MINUTE = 60_000;
const DAY = 86_400_000;
const OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];

/** Reads a dotted path; absent and null both come back as null. */
export function at(event, path) {
  let v = event;
  for (const part of path.split('.')) {
    if (v === null || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, part)) return null;
    v = v[part];
  }
  return v ?? null;
}

const ACCOUNT = 'account_id';
const CUSTOMER = 'customer.id';
const CARD = 'card_id';
const DEVICE = 'device_id';
const PAYEE = 'counterparty.account_id';

const failed = (e) => e.success === false;
const worked = (e) => e.success === true;

// agg:   count | sum | max | distinct | since | last
// key:   the field a past event must share with the current one
// win:   window in minutes, both ends included
// where: extra filter on the past event
// inc:   the current event also counts if it qualifies
export const FEATURES = {
  'f.agents_90m': { agg: 'distinct', field: 'agent_id', types: ['MFS_CASHOUT'], key: ACCOUNT, win: 90, inc: true },
  'f.bills_20m': { agg: 'count', types: ['BILL_PAY'], key: ACCOUNT, win: 20 },
  'f.card_30m': { agg: 'count', types: ['CARD_TXN'], key: CARD, win: 30 },
  'f.card_cnt_5m': { agg: 'count', types: ['CARD_TXN'], key: CARD, win: 5 },
  'f.card_count_10m': { agg: 'count', types: ['CARD_TXN'], key: CARD, win: 10 },
  'f.card_max_120m': { agg: 'max', types: ['CARD_TXN'], key: CARD, win: 120, inc: true },
  'f.card_max_30m': { agg: 'max', types: ['CARD_TXN'], key: CARD, win: 30 },
  'f.card_txn_15m': { agg: 'count', types: ['CARD_TXN'], key: CARD, win: 15 },
  'f.cash_count_60m': { agg: 'count', types: ['MFS_CASHOUT'], key: CUSTOMER, win: 60 },
  'f.cash_max_45m': { agg: 'max', types: ['MFS_CASHOUT'], key: ACCOUNT, win: 45 },
  'f.cashouts_10m': { agg: 'count', types: ['MFS_CASHOUT'], key: ACCOUNT, win: 10 },
  'f.cp_senders_30m': { agg: 'distinct', field: 'account_id', types: ['TRANSFER'], key: PAYEE, win: 30, inc: true },
  'f.cust_amt_60m': { agg: 'sum', types: ['TRANSFER', 'LOGIN'], key: CUSTOMER, win: 60 },
  'f.dev_big_60m': {
    agg: 'count', types: ['TRANSFER', 'MFS_CASHOUT'], key: DEVICE, win: 60, where: (e) => e.amount >= 10000,
  },
  'f.dev_fail_30m': { agg: 'count', types: ['LOGIN'], key: DEVICE, win: 30, where: failed },
  'f.dev_people_60m': { agg: 'distinct', field: 'customer.id', types: ['LOGIN', 'TRANSFER'], key: DEVICE, win: 60 },
  'f.devices_60m': { agg: 'distinct', field: 'device_id', types: ['LOGIN'], key: CUSTOMER, win: 60 },
  'f.failed_25m': { agg: 'count', types: ['LOGIN'], key: CUSTOMER, win: 25, where: failed },
  'f.last_memo': { agg: 'last', field: 'memo', types: ['TRANSFER'], key: ACCOUNT },
  'f.last_out_memo': { agg: 'last', field: 'memo', types: ['TRANSFER', 'MFS_CASHOUT'], key: ACCOUNT },
  'f.last_reset_method': { agg: 'last', field: 'method', types: ['PASSWORD_RESET'], key: CUSTOMER },
  'f.mins_since_device_change': { agg: 'since', types: ['DEVICE_CHANGE'], key: CUSTOMER },
  'f.mins_since_fail': { agg: 'since', types: ['LOGIN'], key: CUSTOMER, where: failed },
  'f.mins_since_login': { agg: 'since', types: ['LOGIN'], key: CUSTOMER, where: worked },
  'f.mins_since_out': { agg: 'since', types: OUT, key: ACCOUNT },
  'f.mins_since_reset': { agg: 'since', types: ['PASSWORD_RESET'], key: CUSTOMER },
  'f.mins_since_sim_swap': { agg: 'since', types: ['SIM_SWAP'], key: CUSTOMER },
  'f.new_device': { agg: 'last', field: 'new_device_id', types: ['DEVICE_CHANGE'], key: CUSTOMER },
  'f.out_cnt_60m': { agg: 'count', types: OUT, key: ACCOUNT, win: 60 },
  'f.out_new_sum_90m': {
    agg: 'sum', types: ['TRANSFER'], key: ACCOUNT, win: 90, where: (e) => e.counterparty.first_seen === null,
  },
  'f.out_sum_30m_inc': { agg: 'sum', types: OUT, key: ACCOUNT, win: 30, inc: true },
  'f.payers_60m': { agg: 'distinct', field: 'account_id', types: ['TRANSFER'], key: PAYEE, win: 60 },
  'f.senders_15m': { agg: 'distinct', field: 'account_id', types: ['TRANSFER'], key: PAYEE, win: 15, inc: true },
  'f.senders_to_cp_60m': { agg: 'distinct', field: 'account_id', types: ['TRANSFER'], key: PAYEE, win: 60, inc: true },
  'f.small_card_10m': { agg: 'count', types: ['CARD_TXN'], key: CARD, win: 10, where: (e) => e.amount <= 100 },
  'f.tr_max_60m': { agg: 'max', types: ['TRANSFER'], key: ACCOUNT, win: 60 },
};
for (const n of [20, 30, 45, 60]) {
  FEATURES[`f.failed_logins_${n}m`] = { agg: 'count', types: ['LOGIN'], key: CUSTOMER, win: n, where: failed };
}
for (const n of [10, 15, 20, 25, 30]) {
  FEATURES[`f.out_count_${n}m`] = { agg: 'count', types: OUT, key: ACCOUNT, win: n };
}
for (const n of [15, 30, 60, 90]) {
  FEATURES[`f.out_sum_${n}m`] = { agg: 'sum', types: OUT, key: ACCOUNT, win: n };
}

/**
 * @param spec    one FEATURES entry
 * @param event   the current event
 * @param history processed events in seq order, each with `time` (epoch ms)
 */
export function computeFeature(spec, event, history) {
  const key = at(event, spec.key);
  if (key === null) return null;
  const now = event.time;

  const qualifies = (e) =>
    spec.types.includes(e.type) && at(e, spec.key) === key && (!spec.where || spec.where(e));

  if (spec.agg === 'since' || spec.agg === 'last') {
    for (let i = history.length - 1; i >= 0; i--) {
      if (!qualifies(history[i])) continue;
      return spec.agg === 'since' ? Math.floor((now - history[i].time) / MINUTE) : at(history[i], spec.field);
    }
    return null;
  }

  // ts grows strictly with seq, so the window is a suffix of the history.
  const from = now - spec.win * MINUTE;
  const rows = [];
  for (let i = history.length - 1; i >= 0 && history[i].time >= from; i--) {
    if (qualifies(history[i])) rows.push(history[i]);
  }
  if (spec.inc && qualifies(event)) rows.push(event);

  if (spec.agg === 'count') return rows.length;
  if (spec.agg === 'distinct') {
    return new Set(rows.map((e) => at(e, spec.field)).filter((v) => v !== null)).size;
  }
  const amounts = rows.map((e) => at(e, 'amount')).filter((v) => v !== null);
  if (spec.agg === 'sum') return amounts.reduce((a, b) => a + b, 0);
  return amounts.length ? Math.max(...amounts) : null;
}

const isTransfer = (e) => e.type === 'TRANSFER';

export const BUILTINS = {
  'account.balance': (e, night) => (MONEY_OUT.has(e.type) ? night.balances.get(e.account_id) : null),
  'txn.hour': (e) => (MONEY_OUT.has(e.type) ? Number(e.ts.slice(11, 13)) : null),
  'txn.geo_is_home': (e) => (MONEY_OUT.has(e.type) && at(e, 'geo') !== null ? e.geo === e.customer.home_geo : null),
  'txn.amount_pct_of_monthly_avg': (e) => {
    if (!MONEY_OUT.has(e.type)) return null;
    // BigInt keeps the floor exact for very large amounts.
    return Number((BigInt(e.amount) * 100n) / BigInt(Math.max(1, e.customer.avg_monthly_out)));
  },
  'counterparty.is_new': (e) => (isTransfer(e) ? e.counterparty.first_seen === null : null),
  'counterparty.first_seen_days': (e) => {
    if (!isTransfer(e) || e.counterparty.first_seen === null) return null;
    return Math.round((Date.parse(e.ts.slice(0, 10)) - Date.parse(e.counterparty.first_seen)) / DAY);
  },
  'counterparty.confirmed_fraud': (e, night) =>
    (isTransfer(e) ? night.confirmedFraud.has(e.counterparty.account_id) : null),
  'counterparty.mins_since_beneficiary_add': (e, night) => {
    if (!isTransfer(e)) return null;
    for (let i = night.history.length - 1; i >= 0; i--) {
      const h = night.history[i];
      if (h.type === 'BENEFICIARY_ADD' && h.customer.id === e.customer.id
        && h.beneficiary.account_id === e.counterparty.account_id) {
        return Math.floor((e.time - h.time) / MINUTE);
      }
    }
    return null;
  },
};

/** Value of any keyword for the current event; null when missing or undefined. */
export function factValue(name, event, night) {
  if (typeof name !== 'string') return null;
  if (EVENT_FIELDS.has(name)) return at(event, name.slice(6));
  if (Object.hasOwn(BUILTINS, name)) return BUILTINS[name](event, night);
  if (Object.hasOwn(FEATURES, name)) return computeFeature(FEATURES[name], event, night.history);
  return null;
}

/** Facts that are echoed in the response: built-ins and features, never event fields. */
export const isGradedFact = (name) => Object.hasOwn(BUILTINS, name) || Object.hasOwn(FEATURES, name);

export const EVENT_FIELDS = new Set([
  'type', 'amount', 'account_id', 'customer.id', 'customer.segment', 'customer.age_band', 'customer.account_age_days',
  'customer.last_active_days', 'customer.avg_monthly_out', 'customer.home_geo', 'geo', 'device_id', 'rail', 'memo',
  'counterparty.account_id', 'counterparty.bank', 'counterparty.name', 'counterparty.first_seen', 'agent_id', 'card_id',
  'merchant.id', 'merchant.category', 'merchant.country', 'entry_mode', 'biller_category', 'source', 'source_country',
  'success', 'old_device_id', 'new_device_id', 'method', 'beneficiary.account_id', 'beneficiary.bank',
  'beneficiary.name', 'ref_seq', 'verdict',
].map((f) => `event.${f}`));

export const isKeyword = (name) => EVENT_FIELDS.has(name) || isGradedFact(name);

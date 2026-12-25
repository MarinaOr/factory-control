// The Accounting tab's readers and writers: the ledger, the plans and the tax rules in the Factory repository's
// company/finance/ (the format is company/finance/ledger.md there; scripts/check-ledger.py checks it). Pure functions:
// no DOM, no network, no storage. Money is whole øre (or cents) from the moment it is read until it is shown, so sums
// never drift: "12.50" becomes 1250 by reading the digits, never by multiplying a float.

export const LEDGER_COLUMNS = ['id', 'date', 'kind', 'category', 'description', 'supplier', 'supplier_country', 'amount', 'currency',
  'amount_dkk', 'vat_dkk', 'product', 'recurring', 'receipt', 'status', 'source', 'note'];
export const SUBSCRIPTION_COLUMNS = ['supplier', 'plan', 'price', 'currency', 'period', 'from', 'to', 'product', 'status', 'note'];

// The fixed type list (categories.json has the same ids with plain-words labels).
const FIXED = {
  expense: ['ai-tools', 'software', 'hosting', 'domains', 'hardware', 'advertising', 'professional-services', 'fees', 'education', 'office',
    'travel', 'other-expense'],
  income: ['sales', 'subscriptions', 'grants', 'other-income']
};
export const TYPE_IDS = FIXED;
const KIND_OF = Object.fromEntries(Object.entries(FIXED).flatMap(([kind, ids]) => ids.map(id => [id, kind])));
// ISO 4217 codes check-ledger.py accepts.
export const CURRENCIES = ['DKK', 'EUR', 'USD', 'GBP', 'SEK', 'NOK', 'ISK', 'CHF', 'PLN', 'CZK', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'INR', 'SGD', 'HKD'];
const OPTIONAL = new Set(['product', 'receipt', 'note']);
const ID = /^L-(\d{4,})$/;
const MONEY = /^\d+\.\d{2}$/;
const COUNTRY = /^[A-Z]{2}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SOURCE = /^(?:ceo|finance-controller|import:[a-z0-9]+(?:-[a-z0-9]+)*)$/;
const RECEIPT = /^company\/finance\/receipts\/\d{4}\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Never written anywhere: card numbers, bank accounts (IBAN) and CPR numbers (the same patterns as check-ledger.py).
const SENSITIVE = [/(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])/, /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/, /(?<![\d.-])\d{6}-?\d{4}(?![\d.-])/];
// R-3: on NFKC text (fullwidth letters and digits become plain ones), with a digit of any script counted as a digit.
const digitsPlain = t => String(t || '').normalize('NFKC').replace(/\p{Nd}/gu, d => (d >= '0' && d <= '9' ? d : '0'));
export const looksSensitive = text => { const t = digitsPlain(text); return SENSITIVE.some(re => re.test(t)); };
// R-2: characters that break a line in some readers (Python's splitlines), or are invisible controls: C0 but tab, line
// feed and carriage return; DEL; C1; the line and paragraph separators. Written as spaces; a row that has one is refused.
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]/g;
const hasControl = t => /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]/.test(String(t || ''));
export const withoutControls = t => String(t ?? '').replace(CONTROL, ' ');

const WORD = { id: 'the id', date: 'the date', kind: 'money in or out', category: 'the type', description: 'the description', supplier: 'the supplier',
  supplier_country: 'the country', amount: 'the amount', currency: 'the currency', amount_dkk: 'the amount in DKK', vat_dkk: 'the VAT',
  product: 'the product', recurring: 'repeats', receipt: 'the receipt', status: 'the status', source: 'who recorded it', note: 'the note' };

// ---------- dates ----------
export function isRealDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
const iso = d => d.toISOString().slice(0, 10);
const utc = s => new Date(`${s}T00:00:00Z`);
export const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return iso(first);
}
const monthOf = s => s.slice(0, 7);
function monthsBetween(a, b) {
  const out = [];
  let [y, m] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = s => (isRealDate(s) ? `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : '');
export const monthText = ym => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
// "1 Jan – 20 Dec 2026", or with both years when they differ.
export function rangeText(from, to) {
  if (!from || !to) return '';
  const a = dayText(from), b = dayText(to);
  return from.slice(0, 4) === to.slice(0, 4) ? `${a.replace(/ \d{4}$/, '')} – ${b}` : `${a} – ${b}`;
}

// ---------- money ----------
// "149.50" → 14950. Only strings that are decimals with two places (the ledger's format).
const cents = s => { const [w, f] = s.split('.'); return Number(w) * 100 + Number(f); };
const twoPlaces = c => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
const group = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// "12,345.50 DKK"; tile: whole amounts drop ".00". A minus is U+2212.
export function formatDkk(ore, { tile = false } = {}) {
  const n = Math.round(Number(ore) || 0), sign = n < 0 ? '\u2212' : '', a = Math.abs(n);
  const whole = group(Math.floor(a / 100)), frac = a % 100;
  return tile && frac === 0 ? `${sign}${whole} DKK` : `${sign}${whole}.${String(frac).padStart(2, '0')} DKK`;
}
// An amount in its own currency: "$20.00", "€5.00", "£3.00", "120.00 DKK"; short: whole amounts drop ".00" ("$4").
const SYMBOL = { USD: '$', EUR: '€', GBP: '£' };
export function formatMoney(c, currency, { short = false } = {}) {
  const a = Math.abs(Math.round(Number(c) || 0)), frac = a % 100;
  const num = short && frac === 0 ? group(Math.floor(a / 100)) : `${group(Math.floor(a / 100))}.${String(frac).padStart(2, '0')}`;
  const sign = c < 0 ? '\u2212' : '';
  return SYMBOL[currency] ? `${sign}${SYMBOL[currency]}${num}` : `${sign}${num} ${currency}`;
}

// What the CEO types: "149", "149.5", "149,50" (a decimal comma). → { value: '149.50', cents } or { error }.
const AMOUNT_WORDS = 'Write the amount with numbers only, e.g. 149 or 149.50.';
export function parseAmount(typed, { allowZero = false } = {}) {
  let s = String(typed ?? '').replace(/\s+/g, '');
  if (/^\d*,\d*$/.test(s)) s = s.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return { error: AMOUNT_WORDS };
  const [w, f = ''] = s.split('.');
  if (f.length > 2) return { error: 'Use at most 2 decimals.' };
  const c = Number(w) * 100 + Number(f.padEnd(2, '0'));
  if (!Number.isSafeInteger(c)) return { error: AMOUNT_WORDS };
  if (c <= 0 && !allowZero) return { error: 'The amount must be more than 0. For a refund, add it as money in.' };
  return { value: twoPlaces(c), cents: c };
}

// ---------- CSV (RFC 4180) ----------
// Records with their place in the text: { fields, start, end } (end: where the record's line break starts).
function records(text) {
  const src = String(text ?? ''), n = src.length, out = [];
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < n) {
    const start = i, fields = [];
    let field = '', quoted = false, atStart = true, end;
    for (;;) {
      if (i >= n) { fields.push(field); end = n; break; }
      const c = src[i];
      if (quoted) {
        if (c === '"') { if (src[i + 1] === '"') { field += '"'; i += 2; } else { quoted = false; i++; } }
        else { field += c; i++; }
        continue;
      }
      if (c === '"' && atStart) { quoted = true; atStart = false; i++; continue; }
      if (c === ',') { fields.push(field); field = ''; atStart = true; i++; continue; }
      if (c === '\r' && src[i + 1] === '\n') { fields.push(field); end = i; i += 2; break; }
      if (c === '\n' || c === '\r') { fields.push(field); end = i; i++; break; }
      field += c; atStart = false; i++;
    }
    out.push({ fields, start, end });
  }
  return out;
}
export const parseCsv = text => records(text).map(r => r.fields);
const csvField = v => { const s = withoutControls(v); return /[",\r\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csvLine = (row, columns = LEDGER_COLUMNS) => columns.map(c => csvField(row[c])).join(',');

// ---------- the ledger ----------
const labelOf = (categories, id) => (Array.isArray(categories) ? categories.find(c => c && c.id === id)?.label : null)
  || String(id).replace(/-/g, ' ').replace(/^\w/, x => x.toUpperCase());

// The reasons a row is refused (check-ledger.py's rules, in plain words). seen/last: the ids so far, updated here.
function rowProblems(r, ids) {
  const why = [];
  for (const f of LEDGER_COLUMNS) if (!OPTIONAL.has(f) && !r[f].trim()) why.push(`${WORD[f]} is empty`);
  const m = ID.exec(r.id);
  if (!m) { if (r.id.trim()) why.push(`'${r.id}' is not an id like L-0001`); }
  else {
    if (ids.seen.has(r.id)) why.push(`the id ${r.id} is used twice (ids are never reused)`);
    else if (Number(m[1]) <= ids.last) why.push(`the id ${r.id} is out of order`);
    ids.seen.add(r.id); ids.last = Math.max(ids.last, Number(m[1]));
  }
  if (r.date && !isRealDate(r.date)) why.push(`'${r.date}' is not a real date (YYYY-MM-DD)`);
  if (r.kind && !FIXED[r.kind]) why.push(`'${r.kind}' is not money in or out (income or expense)`);
  if (r.category) {
    if (!KIND_OF[r.category]) why.push(`'${r.category}' is not a known type`);
    else if (FIXED[r.kind] && KIND_OF[r.category] !== r.kind) why.push(`the type ${r.category} is for ${KIND_OF[r.category] === 'income' ? 'money in' : 'money out'}`);
  }
  if (r.supplier_country && !COUNTRY.test(r.supplier_country)) why.push(`'${r.supplier_country}' is not a two-letter country code`);
  const money = f => {
    if (!r[f]) return null;
    if (!MONEY.test(r[f])) { why.push(`${WORD[f]} '${r[f]}' is not an amount with two decimals, like 150.00`); return null; }
    return cents(r[f]);
  };
  const amount = money('amount');
  if (r.currency && !CURRENCIES.includes(r.currency)) why.push(`'${r.currency}' is not a known currency`);
  const dkk = money('amount_dkk'), vat = money('vat_dkk');
  if (vat !== null && dkk !== null && vat > dkk) why.push('the VAT is more than the amount in DKK');
  if (r.currency === 'DKK' && amount !== null && dkk !== null && amount !== dkk) why.push('in DKK the amount and the amount in DKK must be the same');
  if (r.product && !SLUG.test(r.product)) why.push(`'${r.product}' is not a product name like tidy-tasks`);
  if (r.recurring && !['none', 'monthly', 'yearly'].includes(r.recurring)) why.push(`'${r.recurring}' is not none, monthly or yearly`);
  if (r.receipt && (!RECEIPT.test(r.receipt) || r.receipt.split('/').includes('..'))) why.push('the receipt is not a file under company/finance/receipts/YYYY/');
  if (r.status && !['confirmed', 'estimate'].includes(r.status)) why.push(`'${r.status}' is not confirmed or estimate`);
  if (r.source && !SOURCE.test(r.source)) why.push(`'${r.source}' is not ceo, finance-controller or import:<system>`);
  if (r.status === 'estimate' && !r.note.trim()) why.push('an unconfirmed entry needs a note that says where its figure comes from');
  for (const f of LEDGER_COLUMNS) if (looksSensitive(r[f])) why.push(`${WORD[f]} looks like a card or account number`);
  for (const f of LEDGER_COLUMNS) if (hasControl(r[f])) why.push(`${WORD[f]} has an invisible control character`);
  return why;
}

export function parseLedger(text, categories) {
  const recs = records(text);
  if (!recs.length || recs[0].fields.join('\u0000') !== LEDGER_COLUMNS.join('\u0000')) {
    return { entries: [], problems: [{ line: 1, reason: "The ledger's columns are not the expected ones" }] };
  }
  const entries = [], problems = [], ids = { seen: new Set(), last: 0 };
  recs.slice(1).forEach((rec, i) => {
    const line = i + 2;
    if (rec.fields.length === 1 && rec.fields[0] === '') { problems.push({ line, reason: 'the line is empty' }); return; }
    if (rec.fields.length !== LEDGER_COLUMNS.length) { problems.push({ line, reason: `it has ${rec.fields.length} fields, not ${LEDGER_COLUMNS.length}` }); return; }
    const r = Object.fromEntries(LEDGER_COLUMNS.map((c, k) => [c, rec.fields[k]]));
    const why = rowProblems(r, ids);
    if (why.length) { problems.push({ line, id: r.id, reason: why.join('; ') }); return; }
    entries.push({ ...r, amount: cents(r.amount), amount_dkk: cents(r.amount_dkk), vat_dkk: cents(r.vat_dkk), categoryLabel: labelOf(categories, r.category), line });
  });
  return { entries, problems };
}

// ---------- plans ----------
export function parseSubscriptions(text) {
  const recs = records(text);
  if (!recs.length || recs[0].fields.join('\u0000') !== SUBSCRIPTION_COLUMNS.join('\u0000')) return [];
  const out = [];
  for (const rec of recs.slice(1)) {
    if (rec.fields.length !== SUBSCRIPTION_COLUMNS.length) continue;
    const r = Object.fromEntries(SUBSCRIPTION_COLUMNS.map((c, k) => [c, rec.fields[k]]));
    if (!MONEY.test(r.price) || !isRealDate(r.from) || (r.to && !isRealDate(r.to))) continue;
    out.push({ ...r, price: cents(r.price) });
  }
  return out;
}
export const currentPlans = (periods, today) => periods.filter(p => p.from <= today && (!p.to || p.to >= today));

// For each supplier (and product): plan or price changes between periods that follow each other, plus the first start
// and the last end. Newest first. { date, supplier, before, after }; before null = started, after null = ended.
export function planChanges(periods) {
  const lines = new Map();
  for (const p of periods) {
    const key = `${p.supplier.trim().toLowerCase()}\u0000${p.product}`;
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push(p);
  }
  const out = [];
  for (const list of lines.values()) {
    list.sort((a, b) => a.from.localeCompare(b.from));
    out.push({ date: list[0].from, supplier: list[0].supplier, before: null, after: list[0] });
    for (let i = 0; i < list.length; i++) {
      const a = list[i], b = list[i + 1];
      if (!b) { if (a.to) out.push({ date: a.to, supplier: a.supplier, before: a, after: null }); break; }
      const follows = a.to && addDays(a.to, 1) >= b.from;
      if (follows) {
        if (a.plan !== b.plan || a.price !== b.price || a.currency !== b.currency || a.period !== b.period) out.push({ date: b.from, supplier: b.supplier, before: a, after: b });
      } else {
        if (a.to) out.push({ date: a.to, supplier: a.supplier, before: a, after: null });
        out.push({ date: b.from, supplier: b.supplier, before: null, after: b });
      }
    }
  }
  return out.sort((x, y) => y.date.localeCompare(x.date));
}

// ---------- tax rules (check-ledger.py's checks, so the app refuses exactly what it refuses) ----------
const TAX_STATUS = ['not-registered', 'sole-trader', 'aps'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (o, keys) => { const k = Object.keys(o); return k.length === keys.length && keys.every(x => k.includes(x)); };
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const words = v => typeof v === 'string' && v.trim() !== '';
function sourcesOk(where, obj, problems) {
  const s = obj.sources;
  if (!Array.isArray(s) || !s.every(x => typeof x === 'string' && x.startsWith('https://'))) problems.push(`${where}: sources must be a list of https:// links`);
  else if (!s.length && !String(obj.note ?? '').includes('ASSUMPTION')) problems.push(`${where}: cite an official source, or mark the value ASSUMPTION in its note`);
}
const rateOk = (where, v, problems) => { if (!isNum(v) || v < 0 || v > 1) problems.push(`${where}: the rate must be a number from 0 to 1 (0.25 is 25%)`); };

export function parseTaxRules(text) {
  let data;
  try { data = JSON.parse(String(text ?? '')); } catch { return { rules: null, problems: ['The tax rules are not valid JSON.'] }; }
  if (!isObj(data)) return { rules: null, problems: ['The tax rules must be an object.'] };
  const problems = [];
  if (!sameKeys(data, ['checked', 'status', 'vat', 'estimates', 'notes'])) problems.push('The tax rules need exactly checked, status, vat, estimates and notes.');
  if (typeof data.checked !== 'string' || !isRealDate(data.checked)) problems.push('checked must be the date the rules were checked, YYYY-MM-DD.');
  if (!TAX_STATUS.includes(data.status)) problems.push(`status must be one of ${TAX_STATUS.join(', ')}.`);
  const vat = data.vat;
  if (!isObj(vat) || !sameKeys(vat, ['registered', 'rate', 'registration_threshold_dkk', 'threshold_window', 'note', 'sources'])) {
    problems.push('vat needs exactly registered, rate, registration_threshold_dkk, threshold_window, note and sources.');
  } else {
    if (typeof vat.registered !== 'boolean') problems.push('vat.registered must be true or false.');
    rateOk('vat', vat.rate, problems);
    if (!isNum(vat.registration_threshold_dkk) || vat.registration_threshold_dkk < 0) problems.push('vat.registration_threshold_dkk must be a number in DKK.');
    for (const k of ['threshold_window', 'note']) if (!words(vat[k])) problems.push(`vat.${k} must be plain words.`);
    sourcesOk('vat', vat, problems);
  }
  if (!Array.isArray(data.estimates)) problems.push('estimates must be a list.');
  else {
    const ids = new Set();
    data.estimates.forEach((e, i) => {
      const where = `estimate ${i + 1}`;
      if (!isObj(e) || !sameKeys(e, ['id', 'label', 'applies_to', 'rate', 'note', 'sources'])) { problems.push(`${where}: needs exactly id, label, applies_to, rate, note and sources.`); return; }
      if (typeof e.id !== 'string' || !SLUG.test(e.id) || ids.has(e.id)) problems.push(`${where}: the id must be a unique name such as sole-trader.`);
      ids.add(e.id);
      for (const k of ['label', 'note']) if (!words(e[k])) problems.push(`${where}: ${k} must be plain words.`);
      if (!['profit', 'revenue'].includes(e.applies_to)) problems.push(`${where}: applies_to must be profit or revenue.`);
      rateOk(where, e.rate, problems);
      sourcesOk(where, e, problems);
    });
  }
  if (!Array.isArray(data.notes) || !data.notes.every(words)) problems.push('notes must be a list of plain-words lines.');
  return { rules: data, problems };
}
// The VAT window in months ("12 months" → 12).
export const windowMonths = rules => Number((/(\d+)\s*month/i.exec(String(rules?.vat?.threshold_window || '')) || [])[1]) || 12;

// ---------- the figures ----------
const STEM_WORDS = new RegExp(`\\b(${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  ...MONTHS.map(m => m.toLowerCase())].join('|')})\\b|\\b\\d{4}\\b`, 'g');
// "Claude Pro, December" and "Claude Pro, November" are the same cost.
const stem = d => String(d || '').toLowerCase().replace(STEM_WORDS, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const latestRate = (entries, currency) => {
  const e = entries.filter(x => x.currency === currency && x.amount > 0).sort((a, b) => b.date.localeCompare(a.date))[0];
  return e ? [e.amount_dkk, e.amount] : null;
};

// R-1 / R-8: the repeating costs now start from the current paid plans (subscriptions.csv). A payment belongs to a plan
// when its description names the plan: from the plan's supplier (or its legal name: "Example AI Ireland, Limited" is
// "Example AI"), or from a reseller when the plan's name is clear enough to go by ("Office Suite Personal"). From the
// plan's supplier, a proration (an upgrade, a downgrade, a credit for unused days) and the payments made before the
// plan started (the plan before an upgrade) belong to it too. Those payments are not counted again: the plan stands for
// them. Any other monthly or yearly payment, from that supplier too, is a cost of its own: the latest of each in the
// last 45 days, and yearly ones (in the last year) ÷ 12.
const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PRORATION = /\b(?:upgrade|downgrade|prorat\w*|credit|unused)\b/i;
function belongsTo(e, p) {
  const supplier = p.supplier.trim(), plan = p.plan.trim();
  const fromSupplier = Boolean(supplier) && new RegExp(`^${escapeRe(supplier)}(?![\\p{L}\\p{N}])`, 'iu').test(e.supplier.trim());
  const namesPlan = Boolean(plan) && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(plan)}(?![\\p{L}\\p{N}])`, 'iu').test(e.description);
  if (fromSupplier) return namesPlan || PRORATION.test(e.description) || e.date < p.from;
  // From someone else: only a plan name of more than one short word ("Pro" or "Team" names too much to go by).
  return namesPlan && (plan.includes(' ') || plan.length >= 8);
}
// A plan's price in øre of DKK a month. A DKK price is used as it is (Danish prices include VAT); another currency is
// without VAT, as the price page shows it: × the rate of the plan's latest payment, and × its VAT share when it had VAT.
function planPerMonth(p, payments, all) {
  let dkk = null;
  if (p.currency === 'DKK') dkk = p.price;
  else {
    const last = payments.filter(e => e.currency === p.currency && e.amount > 0).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))[0];
    if (last) {
      const vatShare = last.vat_dkk > 0 && last.amount_dkk > last.vat_dkk ? last.amount_dkk / (last.amount_dkk - last.vat_dkk) : 1;
      dkk = Math.round(p.price * (last.amount_dkk / last.amount) * vatShare);
    } else { const r = latestRate(all, p.currency); if (r) dkk = Math.round(p.price * r[0] / r[1]); }
  }
  if (dkk === null) return null; // no rate to show it in DKK
  return p.period === 'yearly' ? Math.round(dkk / 12) : dkk;
}
function recurringNow(all, today, plans) {
  const paid = (plans || []).filter(p => p.price > 0);
  const spent = all.filter(e => e.kind === 'expense' && e.date <= today);
  const items = [];
  const covered = new Set();
  for (const p of paid) {
    const payments = spent.filter(e => belongsTo(e, p));
    for (const e of payments) covered.add(e);
    const perMonth = planPerMonth(p, payments, all);
    if (perMonth !== null) items.push({ supplier: p.supplier, description: p.plan, perMonth, fromPlans: true });
  }
  const latest = new Map();
  for (const e of spent) {
    if (covered.has(e) || !['monthly', 'yearly'].includes(e.recurring)) continue;
    if (e.date < addDays(today, e.recurring === 'monthly' ? -45 : -366)) continue;
    const key = `${e.recurring}\u0000${e.supplier.trim().toLowerCase()}\u0000${stem(e.description)}`;
    const had = latest.get(key);
    if (!had || e.date > had.date || (e.date === had.date && e.id > had.id)) latest.set(key, e);
  }
  for (const e of latest.values()) {
    items.push({ supplier: e.supplier, description: e.description, perMonth: e.recurring === 'yearly' ? Math.round(e.amount_dkk / 12) : e.amount_dkk, fromPlans: false, id: e.id });
  }
  items.sort((a, b) => b.perMonth - a.perMonth);
  return { perMonth: items.reduce((n, i) => n + i.perMonth, 0), items };
}

// The figures of the entries from `from` to `to` (inclusive; null = all time), in øre.
export function summarise(entries, { from = null, to = null, today = null, plans = [] } = {}) {
  const now = today || iso(new Date());
  const list = entries.filter(e => (!from || e.date >= from) && (!to || e.date <= to));
  const sum = (xs, f) => xs.reduce((n, e) => n + f(e), 0);
  const ins = list.filter(e => e.kind === 'income'), outs = list.filter(e => e.kind === 'expense');
  const income = sum(ins, e => e.amount_dkk), expenses = sum(outs, e => e.amount_dkk);
  let months = [];
  const dates = list.map(e => e.date).sort();
  const first = from || dates[0], last = to || (dates.length ? (dates.at(-1) > now ? dates.at(-1) : now) : null);
  if (first && last && first <= last) {
    const byMonth = new Map(monthsBetween(monthOf(first), monthOf(last)).map(m => [m, { month: m, income: 0, expenses: 0 }]));
    for (const e of list) { const m = byMonth.get(monthOf(e.date)); if (m) m[e.kind === 'income' ? 'income' : 'expenses'] += e.amount_dkk; }
    months = [...byMonth.values()];
  }
  const tally = (keyOf, make) => {
    const map = new Map();
    for (const e of list) {
      const k = keyOf(e);
      if (!map.has(k)) map.set(k, make(e));
      const x = map.get(k);
      if ('amount' in x) x.amount += e.amount_dkk; else x[e.kind === 'income' ? 'income' : 'expenses'] += e.amount_dkk;
    }
    return [...map.values()];
  };
  const byCategory = tally(e => e.category, e => ({ category: e.category, label: e.categoryLabel, kind: e.kind, amount: 0 }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
  const both = x => x.income + x.expenses;
  const byProduct = tally(e => e.product || 'Company', e => ({ product: e.product || 'Company', income: 0, expenses: 0 })).sort((a, b) => both(b) - both(a));
  const bySupplier = tally(e => e.supplier, e => ({ supplier: e.supplier, income: 0, expenses: 0 })).sort((a, b) => both(b) - both(a));
  const estimates = list.filter(e => e.status === 'estimate');
  return {
    from, to, income, expenses, result: income - expenses,
    vatPaid: sum(outs, e => e.vat_dkk), vatCharged: sum(ins, e => e.vat_dkk),
    months, byCategory, byProduct, bySupplier,
    recurring: recurringNow(entries, now, plans),
    unconfirmed: { count: estimates.length, amount: sum(estimates, e => e.amount_dkk) },
    count: list.length
  };
}

export const VAT_TURNOVER = ['sales', 'subscriptions'];
// Rough tax figures: never advice. Money in øre, tax rounded to whole DKK.
export function taxView(summary, rules, { year, last12 } = {}) {
  const estimates = (Array.isArray(rules?.estimates) ? rules.estimates : []).map(e => {
    const appliesTo = e.applies_to, rate = Number(e.rate) || 0;
    const base = appliesTo === 'revenue' ? summary.income : Math.max(0, summary.result);
    return { id: e.id, label: e.label, note: e.note, sources: Array.isArray(e.sources) ? e.sources : [], appliesTo, rate, base,
      tax: Math.round(base * rate / 100) * 100, unverified: /ASSUMPTION/.test(String(e.note || '')) };
  });
  const v = rules?.vat || {};
  let vat;
  if (v.registered === true) vat = { registered: true, toPay: summary.vatCharged - summary.vatPaid, note: v.note || '' };
  else {
    // R-6: only sales and subscriptions count towards the VAT limit, not grants or other income.
    const turnover = (last12 || summary).byCategory.filter(c => VAT_TURNOVER.includes(c.category)).reduce((n, c) => n + c.amount, 0), threshold = Math.round((Number(v.registration_threshold_dkk) || 0) * 100);
    const share = threshold > 0 ? turnover / threshold : 0;
    vat = { registered: false, turnover, threshold, percent: Math.floor(share * 100), level: share >= 1 ? 'over' : share >= 0.75 ? 'close' : 'ok', note: v.note || '' };
  }
  return { year, result: summary.result, estimates, vat };
}

// ---------- writing ----------
const RECEIPT_TYPES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const RECEIPT_EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', heic: 'heic', heif: 'heif', webp: 'webp', pdf: 'pdf' };
const extOf = r => RECEIPT_TYPES[String(r?.type || '').toLowerCase()] || RECEIPT_EXT[(/\.([a-z0-9]+)$/i.exec(String(r?.name || '')) || [])[1]?.toLowerCase()] || null;
export const RECEIPT_LIMIT = 10 * 1024 * 1024;
export const receiptType = ext => Object.entries(RECEIPT_TYPES).find(([, e]) => e === ext)?.[0] || 'application/octet-stream';
// A safe file name from a description: "Øl & café" → "ol-cafe".
export const slugify = t => String(t || '').replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'receipt';
const receiptPathOf = (id, date, description, receipt) => `company/finance/receipts/${date.slice(0, 4)}/${id}-${slugify(description)}.${extOf(receipt) || 'bin'}`;

// The CEO's form → { errors: { field: message }, row } (row null while any message shows). The words are ACC-5-13's.
export function validateEntry(form, { today, categories } = {}) {
  const f = form || {}, errors = {};
  const kind = f.kind === 'income' ? 'income' : 'expense';
  const date = String(f.date || '').trim();
  if (!isRealDate(date) || (today && date > today)) errors.date = "Use the date you paid or were invoiced. It can't be in the future.";
  const category = String(f.category || '');
  if (KIND_OF[category] !== kind) errors.category = kind === 'income' ? 'Choose what kind of income it is.' : 'Choose what kind of cost it is.';
  const description = String(f.description || '').trim(), supplier = String(f.supplier || '').trim(), note = String(f.note || '').trim();
  if (!description) errors.description = 'Say in a few words what it was for.';
  if (!supplier) errors.supplier = kind === 'income' ? 'Who paid you?' : 'Who did you pay?';
  const sensitive = 'This looks like a card or account number. Please leave it out.';
  if (looksSensitive(description)) errors.description = sensitive;
  if (looksSensitive(supplier)) errors.supplier = sensitive;
  if (looksSensitive(note)) errors.note = sensitive;
  const country = String(f.supplier_country || '').trim().toUpperCase();
  if (!COUNTRY.test(country)) errors.supplier_country = 'Use a two-letter country code, e.g. DK or US.';
  const currency = String(f.currency || 'DKK').toUpperCase();
  if (!CURRENCIES.includes(currency)) errors.currency = 'Choose a currency.';
  const amount = parseAmount(f.amount);
  if (amount.error) errors.amount = amount.error;
  let dkk = amount;
  if (currency !== 'DKK') {
    dkk = String(f.amount_dkk ?? '').trim() === '' ? { error: 'Write the amount in DKK from your statement.' } : parseAmount(f.amount_dkk);
    if (dkk.error) errors.amount_dkk = dkk.error;
  }
  let vat = { value: '0.00', cents: 0 };
  if (country === 'DK' && String(f.vat_dkk ?? '').trim() !== '') {
    vat = parseAmount(f.vat_dkk, { allowZero: true });
    if (vat.error) errors.vat_dkk = vat.error;
    else if (!dkk.error && vat.cents > dkk.cents) errors.vat_dkk = "The VAT can't be more than the amount.";
  }
  const product = String(f.product || '');
  if (product && !SLUG.test(product)) errors.product = 'Choose a product, or Company.';
  const recurring = ['monthly', 'yearly'].includes(f.recurring) ? f.recurring : 'none';
  if (f.receipt) {
    const r = f.receipt;
    if (!extOf(r)) errors.receipt = 'Use a photo (JPG, PNG, HEIC) or a PDF.';
    else if (r.size > RECEIPT_LIMIT) errors.receipt = `This file is ${(r.size / 1048576).toFixed(1)} MB. The limit is 10 MB: take the photo again or use a PDF.`;
  }
  if (Object.keys(errors).length) return { errors, row: null };
  return {
    errors,
    row: { id: '', date, kind, category, description, supplier, supplier_country: country, amount: amount.value, currency, amount_dkk: dkk.value,
      vat_dkk: vat.value, product, recurring, receipt: '', status: 'confirmed', source: 'ceo', note }
  };
}

const ensureNewline = t => (t === '' || t.endsWith('\n') ? t : `${t}\n`);
const highestId = text => Math.max(0, ...records(text).slice(1).map(r => Number((ID.exec(r.fields[0] || '') || [])[1] || 0)));
const nextId = text => `L-${String(highestId(text) + 1).padStart(4, '0')}`;

// The ledger with one more row at the end (the next id), the receipt's path when there is one, and the commit message.
export function addEntry(ledgerText, row, { receipt = null } = {}) {
  const base = ensureNewline(String(ledgerText ?? ''));
  const id = nextId(base);
  const receiptPath = receipt ? receiptPathOf(id, row.date, row.description, receipt) : null;
  const full = Object.fromEntries(LEDGER_COLUMNS.map(c => [c, withoutControls(c === 'id' ? id : c === 'receipt' ? receiptPath || '' : row[c])]));
  return { id, text: `${base}${csvLine(full)}\n`, receiptPath, row: full,
    message: `finance: ${id} ${full.kind} ${full.amount_dkk} DKK, ${full.description} (CEO, Factory Control)` };
}

// Estimate entries of the same supplier and amount (2 or more), for "Confirm all".
export function confirmGroups(entries) {
  const map = new Map();
  for (const e of entries) {
    if (e.status !== 'estimate') continue;
    const k = `${e.supplier.trim().toLowerCase()}\u0000${e.currency}\u0000${e.amount}\u0000${e.amount_dkk}`;
    if (!map.has(k)) map.set(k, { supplier: e.supplier, amount_dkk: e.amount_dkk, ids: [], entries: [] });
    map.get(k).ids.push(e.id); map.get(k).entries.push(e);
  }
  return [...map.values()].filter(g => g.ids.length > 1).sort((a, b) => b.ids.length - a.ids.length);
}

// Confirm entries: each changed row becomes "confirmed" (its source kept, a note added), with the amounts, date and
// receipt the CEO gave. Every other line stays byte for byte as it was.
export function confirmEntries(ledgerText, changes, { today } = {}) {
  const text = String(ledgerText ?? ''), recs = records(text);
  const byId = new Map(recs.slice(1).filter(r => r.fields.length === LEDGER_COLUMNS.length).map(r => [r.fields[0], r]));
  const edits = [], receiptPaths = {}, done = [], skipped = [];
  for (const c of changes) {
    const rec = byId.get(c.id);
    if (!rec) { if (c.expect) { skipped.push(c.id); continue; } throw new Error(`${c.id} is not in the accounts any more. Press Refresh.`); }
    const row = Object.fromEntries(LEDGER_COLUMNS.map((k, i) => [k, rec.fields[i]]));
    // R-4: expect = the row as the CEO saw it. When it is no longer unconfirmed, or its amount or date changed, leave it alone.
    if (c.expect && (row.status !== 'estimate' || row.amount_dkk !== c.expect.amount_dkk || row.date !== c.expect.date)) { skipped.push(c.id); continue; }
    if (c.date) row.date = c.date;
    if (c.amount_dkk) { row.amount_dkk = c.amount_dkk; if (row.currency === 'DKK') row.amount = c.amount_dkk; }
    if (c.vat_dkk) row.vat_dkk = c.vat_dkk;
    if (c.receipt) { row.receipt = receiptPathOf(row.id, row.date, row.description, c.receipt); receiptPaths[row.id] = row.receipt; }
    const stamp = `confirmed by the CEO ${today}`;
    row.note = row.note.trim() ? `${row.note}; ${stamp}` : stamp;
    row.status = 'confirmed';
    edits.push([rec, csvLine(row)]); done.push(row);
  }
  edits.sort((a, b) => b[0].start - a[0].start);
  let out = text;
  for (const [rec, line] of edits) out = out.slice(0, rec.start) + line + out.slice(rec.end);
  const message = !done.length ? null : done.length === 1
    ? `finance: confirm ${done[0].id} ${done[0].amount_dkk} DKK, ${done[0].description} (CEO, Factory Control)`
    : `finance: confirm ${done.length} entries as recorded, ${done.map(r => r.id).join(', ')} (CEO, Factory Control)`;
  return { text: out, message, receiptPaths, done: done.map(r => r.id), skipped };
}

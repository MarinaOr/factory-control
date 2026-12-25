// ACC-1, ACC-2, ACC-4 and the testable parts of ACC-5: the Accounting tab's pure functions (js/accounting.js), the
// binary receipt commit (js/github.js), the service worker, the new colour and its contrast.
// The screen itself (ACC-3, ACC-5 layout and dialogs) is checked in tests/e2e.mjs. Fixtures: tests/accounting-fixtures.mjs
// (invented figures only). The real-data tests at the end run Factory's own scripts/check-ledger.py (FACTORY_DIR): the
// app must accept exactly what it accepts.
//
// The contract these tests assume for js/accounting.js. The spec names the readers; the shapes and the write helpers are
// ASSUMPTIONs of these tests:
//   parseCsv(text) → string[][]
//   parseLedger(text, categories) → { entries, problems }   categories: the array in categories.json ({ id, kind, label }).
//     entry: the ledger's columns, with amount, amount_dkk and vat_dkk as integer øre/cents, plus categoryLabel and line.
//     problem: { line, reason }; line counts CSV records, the header being line 1 (as check-ledger.py does).
//   parseSubscriptions(text) → periods [{ supplier, plan, price (integer cents), currency, period, from, to, product, status, note }]
//   currentPlans(periods, today) → periods; planChanges(periods) → [{ date, supplier, before, after }], newest first;
//     before is null when a plan started, after is null when it ended.
//   parseTaxRules(text) → { rules, problems }   problems: strings; never throws.
//   summarise(entries, { from, to, today, plans }) → { income, expenses, result, vatPaid, vatCharged,
//     months: [{ month, income, expenses }], byCategory: [{ category, label, kind, amount }],
//     byProduct: [{ product, income, expenses }], bySupplier: [{ supplier, income, expenses }],
//     recurring: { perMonth, items: [{ supplier, description, perMonth, fromPlans }] }, unconfirmed: { count, amount } }
//     (all money in øre; plans: the current plan periods; today: YYYY-MM-DD)
//   taxView(summary, rules, { year, last12 }) → { year, result, estimates: [{ id, label, note, sources, appliesTo, rate, base, tax,
//     unverified }], vat: { registered, turnover, threshold, percent, level: 'ok' | 'close' | 'over', note } or
//     { registered: true, toPay } }   (money in øre; tax rounded to whole DKK; last12: the summary of the VAT window)
//   formatDkk(øre, { tile }) → "12,345.50 DKK"; tile: true drops ".00" from whole amounts. Minus is U+2212.
//   validateEntry(form, { today, categories }) → { errors: { field: message }, row }   (form fields: the ledger's column
//     names as typed, plus receipt: { name, type, size } or null; row: the ledger columns as strings, null when invalid)
//   addEntry(ledgerText, row, { receipt: { name, type } | null }) → { id, text, receiptPath, message }
//   confirmGroups(entries) → [{ supplier, ids }]   (2 or more unconfirmed entries of the same supplier and amount)
//   confirmEntries(ledgerText, changes, { today }) → { text, message, receiptPaths }   changes: [{ id, amount_dkk?, vat_dkk?,
//     date?, receipt? }] with amounts as ledger strings ("140.12"); receiptPaths: { id: path } for the receipts given.
// js/github.js: commit(branch, files, message) also takes a file as { base64 } (a binary file): it is created as a blob
// with encoding base64 first, then put in the tree by its sha. Text files are committed exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { FACTORY, needsFactory, readFactory } from './factory-files.mjs';
import * as F from './accounting-fixtures.mjs';

const acc = await import('../js/accounting.js').catch(e => ({ missing: e }));
const fn = name => (...args) => {
  if (acc.missing) throw new Error(`js/accounting.js could not be loaded: ${acc.missing.message}`);
  if (typeof acc[name] !== 'function') throw new Error(`js/accounting.js does not export ${name}()`);
  return acc[name](...args);
};
const parseCsv = fn('parseCsv'), parseLedger = fn('parseLedger'), parseSubscriptions = fn('parseSubscriptions');
const currentPlans = fn('currentPlans'), planChanges = fn('planChanges'), parseTaxRules = fn('parseTaxRules');
const summarise = fn('summarise'), taxView = fn('taxView'), formatDkk = fn('formatDkk');
const validateEntry = fn('validateEntry'), addEntry = fn('addEntry'), confirmGroups = fn('confirmGroups'), confirmEntries = fn('confirmEntries');
const { GitHub } = await import('../js/github.js');

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const CATS = F.CATEGORIES;
const entries = () => parseLedger(F.LEDGER, CATS).entries;
const plans = () => currentPlans(parseSubscriptions(F.SUBSCRIPTIONS), F.TODAY);
const YEAR = { from: '2026-01-01', to: '2026-12-31', today: F.TODAY };
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
// Every number anywhere in a value is an integer (no float drift).
const allIntegers = (v, path = 'summary') => {
  if (typeof v === 'number') assert.ok(Number.isInteger(v), `${path} is ${v}, not whole øre`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!['percent', 'rate'].includes(k)) allIntegers(x, `${path}.${k}`);
};

// ---------- ACC-1-1 parseCsv ----------

test('ACC-1-1: parseCsv reads plain rows, with or without a final newline', () => {
  assert.deepEqual(parseCsv('a,b,c\n1,2,3\n'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(parseCsv('a,b,c\n1,2,3'), [['a', 'b', 'c'], ['1', '2', '3']]);
});

test('ACC-1-1: parseCsv reads CRLF line ends', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
});

test('ACC-1-1: parseCsv reads quoted fields: commas, doubled quotes and line breaks inside quotes', () => {
  assert.deepEqual(parseCsv('x,"Domain, one year","Shop ""Nord""","Two lines:\nfirst, then second"\n'),
    [['x', 'Domain, one year', 'Shop "Nord"', 'Two lines:\nfirst, then second']]);
  assert.deepEqual(parseCsv('"a\r\nb",c\r\n'), [['a\r\nb', 'c']], 'a CRLF inside quotes is kept');
});

test('ACC-1-1: parseCsv keeps empty fields, a trailing empty field and an empty quoted field', () => {
  assert.deepEqual(parseCsv('a,,c\n'), [['a', '', 'c']]);
  assert.deepEqual(parseCsv('a,b,\n'), [['a', 'b', '']]);
  assert.deepEqual(parseCsv('"",b\n'), [['', 'b']]);
});

test('ACC-1-1: parseCsv drops a UTF-8 byte-order mark', () => {
  assert.deepEqual(parseCsv('\ufeffid,date\nL-0001,2026-12-01\n'), [['id', 'date'], ['L-0001', '2026-12-01']]);
});

test('ACC-1-1: parseCsv reads the fixture ledger into 9 records of 17 fields', () => {
  const rows = parseCsv(F.LEDGER);
  assert.equal(rows.length, 9);
  for (const r of rows) assert.equal(r.length, 17);
  assert.deepEqual(rows[0], F.COLUMNS);
  assert.equal(rows[7][16], 'Two lines:\nfirst, then second');
});

// ---------- ACC-1-2 parseLedger ----------

test('ACC-1-2: parseLedger types every entry: amounts in whole øre, the category with its label', () => {
  const { entries: list, problems } = parseLedger(F.LEDGER, CATS);
  assert.deepEqual(problems, []);
  assert.deepEqual(list.map(e => e.id), F.ROWS.map(r => r.id));
  const l2 = list.find(e => e.id === 'L-0002');
  assert.deepEqual(pick(l2, ['date', 'kind', 'category', 'categoryLabel', 'description', 'supplier', 'supplier_country', 'amount', 'currency', 'amount_dkk', 'vat_dkk', 'product', 'recurring', 'receipt', 'status', 'source', 'note']), {
    date: '2026-10-03', kind: 'expense', category: 'ai-tools', categoryLabel: 'AI tools and subscriptions', description: 'Claude Pro, October',
    supplier: 'Anthropic', supplier_country: 'US', amount: 2000, currency: 'USD', amount_dkk: 13800, vat_dkk: 0, product: '', recurring: 'monthly',
    receipt: '', status: 'estimate', source: 'finance-controller', note: 'price page 2026-12-20, 1 USD = 6.9 DKK' });
  const l5 = list.find(e => e.id === 'L-0005');
  assert.deepEqual(pick(l5, ['amount', 'currency', 'amount_dkk', 'product', 'receipt']), { amount: 500, currency: 'EUR', amount_dkk: 3730, product: 'tidy-tasks', receipt: F.RECEIPT_L5 });
  const l7 = list.find(e => e.id === 'L-0007');
  assert.deepEqual(pick(l7, ['description', 'supplier', 'amount_dkk', 'vat_dkk', 'note']), { description: 'Keyboard, "quiet" model', supplier: 'Shop "Nord", Aarhus', amount_dkk: 49995, vat_dkk: 9999, note: 'Two lines:\nfirst, then second' });
  assert.equal(list.find(e => e.id === 'L-0001').line, 2, 'the line it came from');
});

test('ACC-1-2: "12.50" is 1250 øre, and amounts never become floats', () => {
  const { entries: list } = parseLedger(F.ledgerText([{ ...F.ROWS[0], id: 'L-0001', amount: '12.50', amount_dkk: '12.50', vat_dkk: '2.50' }]), CATS);
  assert.deepEqual(pick(list[0], ['amount', 'amount_dkk', 'vat_dkk']), { amount: 1250, amount_dkk: 1250, vat_dkk: 250 });
  // 0.29 * 100 is 28.999999999999996 in floating point: the parser must not multiply.
  const { entries: l2 } = parseLedger(F.ledgerText([{ ...F.ROWS[0], amount: '0.29', amount_dkk: '0.29', vat_dkk: '0.00' }]), CATS);
  assert.equal(l2[0].amount_dkk, 29);
  const { entries: l3 } = parseLedger(F.ledgerText([{ ...F.ROWS[0], amount: '1234567.89', amount_dkk: '1234567.89', vat_dkk: '0.00' }]), CATS);
  assert.equal(l3[0].amount_dkk, 123456789);
});

test('ACC-1-2: a bad row is listed with its line and reason, and left out; the rest still show', () => {
  const rows = [F.ROWS[0],
    { ...F.ROWS[1], date: '2026-13-01' },             // line 3: not a real date
    { ...F.ROWS[2], id: '' },                        // line 4: no id
    { ...F.ROWS[3], category: 'food' },              // line 5: unknown category
    { ...F.ROWS[4], kind: 'refund' },                // line 6: unknown kind
    { ...F.ROWS[5], amount_dkk: '12.5' },            // line 7: not a decimal with two decimals
    F.ROWS[7]];
  const { entries: list, problems } = parseLedger(F.ledgerText(rows), CATS);
  assert.deepEqual(list.map(e => e.id), ['L-0001', 'L-0008']);
  assert.deepEqual(problems.map(p => p.line), [3, 4, 5, 6, 7]);
  for (const p of problems) assert.ok(typeof p.reason === 'string' && p.reason.length > 5, `line ${p.line} says why`);
  assert.match(problems[0].reason, /2026-13-01/, 'the reason quotes the bad value');
  assert.match(problems[0].reason, /not a real date/);
  assert.match(problems[2].reason, /food/);
  const sum = summarise(list, { from: null, to: null, today: F.TODAY });
  assert.equal(sum.expenses, 12000 + 2760, 'only the good rows are counted');
});

test('ACC-1-2: a wrong header gives no entries and one problem', () => {
  for (const header of [F.LEDGER_HEADER.replace('amount_dkk', 'amount_dk'), F.LEDGER_HEADER.split(',').slice(0, 16).join(','), 'date,id' + F.LEDGER_HEADER.slice(7), '']) {
    const text = [header, F.ledgerLine(F.ROWS[0])].join('\n') + '\n';
    const r = parseLedger(text, CATS);
    assert.deepEqual(r.entries, [], `header ${JSON.stringify(header.slice(0, 30))}: no entries`);
    assert.equal(r.problems.length, 1);
    assert.equal(r.problems[0].reason, "The ledger's columns are not the expected ones");
  }
});

test('ACC-1-2: a header-only ledger is empty, with no problems', () => {
  assert.deepEqual(parseLedger(F.EMPTY_LEDGER, CATS), { entries: [], problems: [] });
  assert.deepEqual(parseLedger(F.LEDGER_HEADER, CATS), { entries: [], problems: [] }, 'with no final newline');
});

test('ACC-1-2: the category must belong to the row\'s kind', () => {
  const { entries: list, problems } = parseLedger(F.ledgerText([{ ...F.ROWS[0], category: 'sales' }]), CATS);
  assert.deepEqual(list, []);
  assert.equal(problems[0].line, 2);
});

// ---------- ACC-1-3 plans ----------

test('ACC-1-3: parseSubscriptions reads plan periods, prices in whole cents', () => {
  const periods = parseSubscriptions(F.SUBSCRIPTIONS);
  assert.equal(periods.length, 8);
  assert.deepEqual(pick(periods[1], ['supplier', 'plan', 'price', 'currency', 'period', 'from', 'to', 'product', 'status', 'note']),
    { supplier: 'GitHub', plan: 'Free', price: 0, currency: 'USD', period: 'monthly', from: '2026-01-01', to: '2026-11-14', product: '', status: 'confirmed', note: '2,000 Actions minutes a month' });
  assert.equal(periods[0].price, 2000);
  assert.ok(!periods[0].to, 'an empty `to` is the current plan');
  assert.equal(periods[4].period, 'yearly');
});

test('ACC-1-3: currentPlans keeps the periods that apply today, `to` inclusive', () => {
  const periods = parseSubscriptions(F.SUBSCRIPTIONS);
  const names = day => currentPlans(periods, day).map(p => `${p.supplier} ${p.plan}`).sort();
  assert.deepEqual(names(F.TODAY), ['Anthropic Claude Pro', 'Design App Pro', 'Example CI Free', 'Example Hosting Starter', 'GitHub Team', 'Nordic Domains Domain']);
  assert.ok(names('2026-11-14').includes('GitHub Free') && !names('2026-11-14').includes('GitHub Team'), 'the last day of the free plan');
  assert.ok(names('2026-11-15').includes('GitHub Team') && !names('2026-11-15').includes('GitHub Free'), 'the first day of Team');
  assert.ok(!names('2026-09-30').includes('Anthropic Claude Pro'), 'not before it started');
  assert.ok(names('2026-06-30').includes('Old Tool Basic') && !names('2026-07-01').includes('Old Tool Basic'));
});

test('ACC-1-3: planChanges lists plan changes, starts and ends, newest first', () => {
  const changes = planChanges(parseSubscriptions(F.SUBSCRIPTIONS));
  const dates = changes.map(c => c.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'newest first');
  const gh = changes.find(c => c.supplier === 'GitHub' && c.before && c.after);
  assert.ok(gh, 'GitHub: Free → Team');
  assert.deepEqual([gh.date, gh.before.plan, gh.after.plan, gh.before.price, gh.after.price], ['2026-11-15', 'Free', 'Team', 0, 400]);
  assert.equal(changes.filter(c => c.supplier === 'GitHub' && c.before && c.after).length, 1, 'one change for GitHub');
  const ended = changes.find(c => c.supplier === 'Old Tool' && !c.after);
  assert.ok(ended && ended.date === '2026-06-30' && ended.before.plan === 'Basic', 'Old Tool ended on 30 Jun');
  const started = changes.find(c => c.supplier === 'Old Tool' && !c.before);
  assert.ok(started && started.date === '2026-03-01', 'and started on 1 Mar');
  assert.ok(!changes.some(c => c.supplier === 'GitHub' && !c.after), 'Free was followed by Team, so it did not "end"');
});

test('ACC-1-3: a price change on the same plan is a change', () => {
  const text = [F.SUBSCRIPTIONS_HEADER, 'Anthropic,Claude Pro,18.00,USD,monthly,2026-01-01,2026-05-31,,confirmed,', 'Anthropic,Claude Pro,20.00,USD,monthly,2026-06-01,,,confirmed,'].join('\n') + '\n';
  const c = planChanges(parseSubscriptions(text)).find(x => x.before && x.after);
  assert.deepEqual([c.date, c.before.price, c.after.price], ['2026-06-01', 1800, 2000]);
});

// ---------- ACC-1-4 tax rules ----------

test('ACC-1-4: parseTaxRules reads valid rules with no problems', () => {
  const { rules, problems } = parseTaxRules(F.TAX_RULES);
  assert.deepEqual(problems, []);
  assert.equal(rules.status, 'not-registered');
  assert.equal(rules.vat.registration_threshold_dkk, 50000);
  assert.equal(rules.estimates.length, 3);
});

test('ACC-1-4: bad or missing parts give a problem, never a crash', () => {
  const variants = {
    'not JSON': 'not json {',
    'an array': '[]',
    'no vat': JSON.stringify({ ...F.TAX_RULES_OBJ, vat: undefined }),
    'unknown status': JSON.stringify({ ...F.TAX_RULES_OBJ, status: 'registered' }),
    'a rate of 25 (not a fraction)': JSON.stringify({ ...F.TAX_RULES_OBJ, vat: { ...F.TAX_RULES_OBJ.vat, rate: 25 } }),
    'estimates not a list': JSON.stringify({ ...F.TAX_RULES_OBJ, estimates: {} }),
    'applies_to income': JSON.stringify({ ...F.TAX_RULES_OBJ, estimates: [{ ...F.TAX_RULES_OBJ.estimates[0], applies_to: 'income' }] }),
    'a threshold as text': JSON.stringify({ ...F.TAX_RULES_OBJ, vat: { ...F.TAX_RULES_OBJ.vat, registration_threshold_dkk: '50000' } })
  };
  for (const [name, text] of Object.entries(variants)) {
    let r;
    assert.doesNotThrow(() => { r = parseTaxRules(text); }, name);
    assert.ok(Array.isArray(r.problems) && r.problems.length > 0, `${name}: a problem`);
    for (const p of r.problems) assert.equal(typeof p, 'string', `${name}: problems are plain words`);
  }
});

// ---------- ACC-1-5 summarise ----------

test('ACC-1-5: this year\'s totals: money in, money out, the result and VAT, in øre', () => {
  const s = summarise(entries(), YEAR);
  assert.deepEqual(pick(s, ['income', 'expenses', 'result', 'vatPaid', 'vatCharged']), F.EXPECT.year2026);
  allIntegers(s);
});

test('ACC-1-5: the range is inclusive; null is all time', () => {
  assert.deepEqual(pick(summarise(entries(), { from: '2025-01-01', to: '2025-12-31', today: F.TODAY }), ['income', 'expenses', 'result', 'vatPaid', 'vatCharged']), F.EXPECT.year2025);
  assert.deepEqual(pick(summarise(entries(), { from: null, to: null, today: F.TODAY }), ['income', 'expenses', 'result', 'vatPaid', 'vatCharged']), F.EXPECT.allTime);
  assert.equal(summarise(entries(), { from: '2026-12-03', to: '2026-12-03', today: F.TODAY }).expenses, 13800, 'one day: L-0004 only');
  assert.equal(summarise(entries(), { from: '2026-12-04', to: '2026-12-14', today: F.TODAY }).expenses, 0);
});

test('ACC-1-5: month by month: every month of the range, zeros included', () => {
  const s = summarise(entries(), YEAR);
  assert.deepEqual(s.months.map(m => m.month), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map(m => `2026-${m}`));
  for (const m of s.months) {
    const [income, expenses] = F.EXPECT.months2026[m.month] || [0, 0];
    assert.deepEqual([m.income, m.expenses], [income, expenses], m.month);
  }
  const part = summarise(entries(), { from: '2026-10-15', to: '2026-12-20', today: F.TODAY });
  assert.deepEqual(part.months.map(m => [m.month, m.income, m.expenses]), [['2026-10', 0, 0], ['2026-11', 0, 29530], ['2026-12', 50000, 16560]],
    'L-0002 (3 Oct) is before the range, so October is 0');
  assert.deepEqual(summarise(entries(), { from: null, to: null, today: F.TODAY }).months.map(m => m.month)[0], '2025-12', 'all time starts at the first entry');
  assert.equal(summarise(entries(), { from: null, to: null, today: F.TODAY }).months.length, 13);
});

test('ACC-1-5: per category (with labels), per product ("Company" for none) and per supplier', () => {
  const s = summarise(entries(), YEAR);
  const cats = Object.fromEntries(s.byCategory.map(c => [c.category, c.amount]));
  assert.deepEqual(cats, F.EXPECT.byCategory2026);
  assert.equal(s.byCategory.find(c => c.category === 'domains').label, 'Domain names');
  assert.equal(s.byCategory.find(c => c.category === 'sales').kind, 'income');
  const exp = s.byCategory.filter(c => c.kind === 'expense').map(c => c.amount);
  assert.deepEqual(exp, [...exp].sort((a, b) => b - a), 'sorted by amount');
  const products = Object.fromEntries(s.byProduct.map(p => [p.product, [p.income, p.expenses]]));
  assert.deepEqual(products, { Company: [0, 56160], 'tidy-tasks': [50000, 3730] });
  const anthropic = s.bySupplier.find(x => x.supplier === 'Anthropic');
  assert.deepEqual([anthropic.income, anthropic.expenses], [0, 41400]);
  assert.equal(s.bySupplier.find(x => x.supplier === 'App Store').income, 50000);
});

test('ACC-1-5: unconfirmed entries are counted and summed', () => {
  assert.deepEqual(summarise(entries(), YEAR).unconfirmed, F.EXPECT.unconfirmed);
  assert.deepEqual(summarise(entries(), { from: '2025-01-01', to: '2025-12-31', today: F.TODAY }).unconfirmed, { count: 0, amount: 0 });
});

// Changed by review finding R-1 (see tests/acc-r2.test.js): "Each month" starts from the current plans; ledger payments
// count only when no current plan covers them.
test('ACC-1-5 / UX note 5 / ACC-R2-1: recurring per month: the current paid plans, then the latest monthly payment of each other cost in 45 days, yearly ÷ 12', () => {
  const s = summarise(entries(), { ...YEAR, plans: plans() });
  assert.equal(s.recurring.perMonth, F.EXPECT.recurring);
  const items = s.recurring.items;
  const fromPlans = items.filter(i => i.fromPlans);
  assert.deepEqual(fromPlans.map(i => [i.supplier, i.perMonth]).sort(), [['Anthropic', 13800], ['Design App', 7500], ['Example Hosting', 3730], ['GitHub', 2760], ['Nordic Domains', 1000]],
    'every current paid plan, marked as from your plans; the ledger payments of those plans are not added again');
  assert.equal(items.length, 5, 'no ledger payment outside a plan');
  assert.equal(items.filter(i => i.supplier === 'Anthropic').length, 1, 'Claude Pro counts once');
  assert.equal(items.find(i => i.supplier === 'Anthropic').perMonth, 13800);
  assert.equal(items.find(i => i.supplier === 'Nordic Domains').perMonth, 1000, 'a yearly cost ÷ 12');
  assert.ok(!items.some(i => /Example CI/.test(i.supplier)), 'free plans add nothing');
  assert.ok(!items.some(i => /Old Tool/.test(i.supplier)), 'ended plans add nothing');
  assert.ok(items.filter(i => !i.fromPlans).every(i => !i.fromPlans), 'ledger costs are not marked');
  allIntegers(s.recurring, 'recurring');
});

test('ACC-1-5: recurring: two payments of the same plan in the window count once (the latest)', () => {
  const s = summarise(entries(), { from: null, to: null, today: '2026-12-10', plans: [] });
  // From 2026-12-10 the window starts on 2026-10-26: L-0003 (3 Nov) and L-0004 (3 Dec) are both in it.
  assert.equal(s.recurring.items.filter(i => i.supplier === 'Anthropic').length, 1);
  assert.equal(s.recurring.perMonth, 13800 + 3730 + 1000, 'Anthropic once, hosting, the domain; GitHub (15 Dec) is in the future that day');
});

test('ACC-1-5: recurring: a monthly cost with no payment in the last 45 days is not counted', () => {
  const old = [{ ...F.ROWS[7], date: '2026-10-01' }];
  const s = summarise(parseLedger(F.ledgerText(old), CATS).entries, { from: null, to: null, today: F.TODAY, plans: [] });
  assert.equal(s.recurring.perMonth, 0);
});

test('ACC-1-5: no float drift: ten 0.10 DKK and three 19.99 DKK add up exactly', () => {
  const rows = [];
  for (let i = 1; i <= 10; i++) rows.push({ ...F.ROWS[0], id: `L-${String(i).padStart(4, '0')}`, amount: '0.10', amount_dkk: '0.10', vat_dkk: '0.00', recurring: 'none' });
  for (let i = 11; i <= 13; i++) rows.push({ ...F.ROWS[0], id: `L-${String(i).padStart(4, '0')}`, amount: '19.99', amount_dkk: '19.99', vat_dkk: '0.00', recurring: 'none' });
  const s = summarise(parseLedger(F.ledgerText(rows), CATS).entries, { from: null, to: null, today: F.TODAY });
  assert.equal(s.expenses, 100 + 5997);
  assert.equal(formatDkk(s.expenses), '60.97 DKK', '0.1 + 0.2 style errors never show');
  allIntegers(s);
});

// ---------- ACC-1-6 taxView ----------

const yearOf = list => summarise(parseLedger(F.ledgerText(list), CATS).entries, { from: '2026-01-01', to: '2026-12-31', today: F.TODAY });
const sale = (id, amount) => ({ id, date: '2026-06-01', kind: 'income', category: 'sales', description: 'Sales', supplier: 'App Store', supplier_country: 'US',
  amount, currency: 'DKK', amount_dkk: amount, vat_dkk: '0.00', recurring: 'none', status: 'confirmed', source: 'ceo' });
const cost = (id, amount) => ({ ...F.ROWS[0], id, date: '2026-06-02', amount, amount_dkk: amount, vat_dkk: '0.00', recurring: 'none' });
const rules = () => parseTaxRules(F.TAX_RULES).rules;

test('ACC-1-6: on a profit, each profit estimate is max(0, result) × rate, rounded to whole DKK', () => {
  const s = yearOf([sale('L-0001', '10000.00'), cost('L-0002', '2000.00')]); // profit 8,000.00
  const v = taxView(s, rules(), { year: 2026, last12: s });
  assert.equal(v.year, 2026);
  assert.equal(v.result, 800000);
  const est = Object.fromEntries(v.estimates.map(e => [e.id, e]));
  assert.equal(est['sole-trader'].tax, 296000, '8,000 × 37% = 2,960 DKK');
  assert.equal(est['sole-trader'].base, 800000);
  assert.equal(est.aps.tax, 176000);
  assert.deepEqual(pick(est['sole-trader'], ['label', 'note', 'sources', 'appliesTo', 'rate']),
    { label: 'If you register as a sole trader', note: 'Leaves out deductions and the personal allowance.', sources: ['https://skat.dk/'], appliesTo: 'profit', rate: 0.37 });
});

test('ACC-1-6: a revenue estimate is rate × money in, whatever the result', () => {
  const s = yearOf([sale('L-0001', '10000.00'), cost('L-0002', '12000.00')]); // a loss of 2,000
  const v = taxView(s, rules(), { year: 2026, last12: s });
  const est = Object.fromEntries(v.estimates.map(e => [e.id, e]));
  assert.equal(est['sales-share'].tax, 100000, '10% of 10,000 = 1,000 DKK');
  assert.equal(est['sales-share'].base, 1000000);
  assert.equal(est['sole-trader'].tax, 0, 'no profit, no tax on profit');
  assert.equal(est.aps.tax, 0);
  assert.equal(v.result, -200000);
});

test('ACC-1-6: rounding to whole DKK', () => {
  const s = yearOf([sale('L-0001', '1234.56')]); // 1,234.56 × 0.37 = 456.7872 → 457
  const v = taxView(s, rules(), { year: 2026, last12: s });
  assert.equal(v.estimates.find(e => e.id === 'sole-trader').tax, 45700);
  assert.equal(v.estimates.find(e => e.id === 'aps').tax, 27200, '1,234.56 × 0.22 = 271.6032 → 272');
  allIntegers(v.estimates, 'estimates');
});

test('ACC-1-6 / ACC-5-9: an estimate whose note says ASSUMPTION is marked unverified', () => {
  const s = yearOf([sale('L-0001', '100.00')]);
  const v = taxView(s, rules(), { year: 2026, last12: s });
  assert.deepEqual(v.estimates.map(e => [e.id, !!e.unverified]), [['sole-trader', false], ['aps', true], ['sales-share', false]]);
});

test('ACC-1-6: not registered: sales in the VAT window against the limit, with the percentage and the note', () => {
  const at = amount => { const s = yearOf([sale('L-0001', amount)]); return taxView(s, rules(), { year: 2026, last12: s }).vat; };
  const v = at('3200.00');
  assert.equal(v.registered, false);
  assert.deepEqual(pick(v, ['turnover', 'threshold', 'percent', 'level']), { turnover: 320000, threshold: 5000000, percent: 6, level: 'ok' });
  assert.equal(v.note, 'Register for VAT before sales pass the limit in 12 months.');
  assert.equal(at('37499.99').level, 'ok', 'just under 75%');
  assert.equal(at('37500.00').level, 'close', 'from 75%: getting close');
  assert.equal(at('49999.99').level, 'close');
  assert.equal(at('50000.00').level, 'over', 'from 100%: over the limit');
  assert.equal(at('50000.00').percent, 100);
});

test('ACC-1-6: the VAT window is the summary given for it, not the year', () => {
  const year = yearOf([sale('L-0001', '1000.00')]);
  const window = yearOf([sale('L-0001', '1000.00'), sale('L-0002', '4000.00')]);
  assert.equal(taxView(year, rules(), { year: 2026, last12: window }).vat.turnover, 500000);
});

test('ACC-1-6: registered for VAT: VAT on sales minus VAT on costs', () => {
  const r = { ...rules(), status: 'sole-trader', vat: { ...rules().vat, registered: true } };
  const s = yearOf([{ ...sale('L-0001', '2500.00'), supplier_country: 'DK', vat_dkk: '500.00' }, { ...cost('L-0002', '600.00'), vat_dkk: '120.00' }]);
  const v = taxView(s, r, { year: 2026, last12: s }).vat;
  assert.equal(v.registered, true);
  assert.equal(v.toPay, 38000);
});

// ---------- ACC-1-7 formatDkk ----------

test('ACC-1-7: formatDkk: grouping with commas, a dot and two decimals, "DKK"', () => {
  assert.equal(formatDkk(1234550), '12,345.50 DKK');
  assert.equal(formatDkk(0), '0.00 DKK');
  assert.equal(formatDkk(5), '0.05 DKK');
  assert.equal(formatDkk(14900), '149.00 DKK');
  assert.equal(formatDkk(100000000), '1,000,000.00 DKK');
});

test('ACC-1-7 / ACC-5-1: a negative amount has a real minus sign (U+2212)', () => {
  assert.equal(formatDkk(-14900), '\u2212149.00 DKK');
  assert.equal(formatDkk(-178800, { tile: true }), '\u22121,788 DKK');
});

test('ACC-1-7: headline tiles drop ".00" from whole amounts only', () => {
  assert.equal(formatDkk(320000, { tile: true }), '3,200 DKK');
  assert.equal(formatDkk(1250, { tile: true }), '12.50 DKK');
  assert.equal(formatDkk(320000), '3,200.00 DKK', 'elsewhere the decimals stay');
});

// ---------- ACC-2-1 / ACC-5-13 validation ----------

const FORM = { kind: 'expense', date: '2026-12-20', category: 'ai-tools', description: 'Claude Pro', supplier: 'Anthropic', supplier_country: 'US',
  amount: '149.00', currency: 'DKK', amount_dkk: '', vat_dkk: '', product: '', recurring: 'monthly', note: '', receipt: null };
const check = (changes, today = F.TODAY) => validateEntry({ ...FORM, ...changes }, { today, categories: CATS });

test('ACC-2-1: a valid entry gives a row in the ledger\'s format: confirmed, recorded by the CEO', () => {
  const { errors, row } = check({});
  assert.deepEqual(errors, {});
  assert.deepEqual(pick(row, ['date', 'kind', 'category', 'description', 'supplier', 'supplier_country', 'amount', 'currency', 'amount_dkk', 'vat_dkk', 'product', 'recurring', 'status', 'source', 'note']), {
    date: '2026-12-20', kind: 'expense', category: 'ai-tools', description: 'Claude Pro', supplier: 'Anthropic', supplier_country: 'US', amount: '149.00', currency: 'DKK',
    amount_dkk: '149.00', vat_dkk: '0.00', product: '', recurring: 'monthly', status: 'confirmed', source: 'ceo', note: '' });
});

test('ACC-2-1 / UX note 1: "149", "149.5", "149.50" and "149,50" are all accepted', () => {
  for (const [typed, want] of [['149', '149.00'], ['149.5', '149.50'], ['149.50', '149.50'], ['149,50', '149.50'], [' 149,5 ', '149.50'], ['0,01', '0.01']]) {
    const { errors, row } = check({ amount: typed });
    assert.deepEqual(errors, {}, typed);
    assert.equal(row.amount, want, typed);
    assert.equal(row.amount_dkk, want, `${typed}: a DKK amount is also the DKK amount`);
  }
});

test('ACC-2-1: a foreign currency needs the DKK amount from the statement; it may use a decimal comma too', () => {
  assert.equal(check({ currency: 'USD', amount: '21,60' }).errors.amount_dkk, 'Write the amount in DKK from your statement.');
  const { errors, row } = check({ currency: 'USD', amount: '21,60', amount_dkk: '149,00' });
  assert.deepEqual(errors, {});
  assert.deepEqual([row.amount, row.currency, row.amount_dkk], ['21.60', 'USD', '149.00']);
});

test('ACC-5-13: the amount messages, in plain words', () => {
  for (const typed of ['abc', '', '12a', '1.2.3']) assert.equal(check({ amount: typed }).errors.amount, 'Write the amount with numbers only, e.g. 149 or 149.50.', JSON.stringify(typed));
  for (const typed of ['0', '0.00', '0,00']) assert.equal(check({ amount: typed }).errors.amount, 'The amount must be more than 0. For a refund, add it as money in.', typed);
  for (const typed of ['149.505', '149,505', '0.001']) assert.equal(check({ amount: typed }).errors.amount, 'Use at most 2 decimals.', typed);
  assert.equal(check({ amount: '149.00' }).row !== null, true);
  assert.equal(check({ amount: 'abc' }).row, null, 'no row while a message shows');
});

test('ACC-5-13: type, description and supplier messages, by kind', () => {
  assert.equal(check({ category: '' }).errors.category, 'Choose what kind of cost it is.');
  assert.equal(check({ kind: 'income', category: '' }).errors.category, 'Choose what kind of income it is.');
  assert.ok(check({ category: 'sales' }).errors.category, 'an income type on money out');
  assert.equal(check({ description: '  ' }).errors.description, 'Say in a few words what it was for.');
  assert.equal(check({ supplier: '' }).errors.supplier, 'Who did you pay?');
  assert.equal(check({ kind: 'income', category: 'sales', supplier: '' }).errors.supplier, 'Who paid you?');
});

test('ACC-5-13: VAT can\'t be more than the amount; it may use a decimal comma', () => {
  assert.equal(check({ supplier_country: 'DK', vat_dkk: '200.00' }).errors.vat_dkk, "The VAT can't be more than the amount.");
  const { errors, row } = check({ supplier_country: 'DK', vat_dkk: '29,80' });
  assert.deepEqual(errors, {});
  assert.equal(row.vat_dkk, '29.80');
});

test('ACC-5-13 / UX note 2: a bad or future date is refused', () => {
  const msg = "Use the date you paid or were invoiced. It can't be in the future.";
  for (const d of ['2026-12-21', '2027-01-01', '2026-02-30', '2026-13-01', '', '20.12.2026']) assert.equal(check({ date: d }).errors.date, msg, JSON.stringify(d));
  for (const d of ['2026-12-20', '2026-12-19', '2025-01-31']) assert.equal(check({ date: d }).errors.date, undefined, d);
});

test('ACC-5-13 / UX note 2: card numbers, bank accounts (IBAN) and CPR numbers are refused in the description, supplier and note', () => {
  const msg = 'This looks like a card or account number. Please leave it out.';
  const bad = ['Paid with 4111 1111 1111 1111', 'card 4111-1111-1111-1111', '4111111111111111', 'IBAN DK5000400440116243', 'DK50 0040 0440 1162 43',
    'CPR 010190-1234', 'cpr 0101901234', 'account 1234567890123'];
  for (const field of ['description', 'supplier', 'note']) {
    for (const text of bad) assert.equal(check({ [field]: text }).errors[field], msg, `${field}: ${text}`);
  }
  const fine = ['price page 2026-12-20, 1 USD = 6.9 DKK', 'Phone +45 12 34 56 78', 'Order 123456', 'Claude Pro, December', 'Invoice 2026-0042'];
  for (const text of fine) assert.deepEqual(check({ note: text }).errors, {}, text);
});

test('ACC-5-13: the receipt must be a photo or a PDF of at most 10 MB', () => {
  assert.equal(check({ receipt: { name: 'notes.txt', type: 'text/plain', size: 1000 } }).errors.receipt, 'Use a photo (JPG, PNG, HEIC) or a PDF.');
  assert.match(check({ receipt: { name: 'scan.pdf', type: 'application/pdf', size: 12_000_000 } }).errors.receipt || '',
    /^This file is 1[12]\.\d MB\. The limit is 10 MB: take the photo again or use a PDF\.$/);
  for (const r of [{ name: 'scan.pdf', type: 'application/pdf', size: 9_000_000 }, { name: 'r.jpg', type: 'image/jpeg', size: 200_000 },
    { name: 'r.png', type: 'image/png', size: 200_000 }, { name: 'r.heic', type: 'image/heic', size: 2_000_000 }]) {
    assert.equal(check({ receipt: r }).errors.receipt, undefined, r.name);
  }
});

// ---------- ACC-2-2 adding an entry ----------

test('ACC-2-2: addEntry appends the next id, with correct CSV quoting; the rest of the ledger is unchanged', () => {
  const { row } = check({ description: 'Keyboard, "pro" edition', note: 'Bought in a hurry,\nsecond line', currency: 'DKK', amount: '149' });
  const r = addEntry(F.LEDGER, row, { receipt: null });
  assert.equal(r.id, 'L-0009');
  assert.ok(r.text.startsWith(F.LEDGER), 'the old rows are kept as they were');
  assert.ok(r.text.endsWith('\n'));
  assert.match(r.text.slice(F.LEDGER.length), /^L-0009,2026-12-20,expense,ai-tools,"Keyboard, ""pro"" edition",Anthropic,US,149\.00,DKK,149\.00,0\.00,,monthly,,confirmed,ceo,"Bought in a hurry,\nsecond line"\n$/);
  const back = parseLedger(r.text, CATS);
  assert.deepEqual(back.problems, []);
  assert.equal(back.entries.at(-1).description, 'Keyboard, "pro" edition');
  assert.equal(r.receiptPath, null);
});

test('ACC-2-2: the commit message names the id, the kind, the DKK amount and the description', () => {
  const { row } = check({});
  assert.equal(addEntry(F.LEDGER, row, { receipt: null }).message, 'finance: L-0009 expense 149.00 DKK, Claude Pro (CEO, Factory Control)');
  const income = check({ kind: 'income', category: 'sales', description: 'First sales', supplier: 'App Store', amount: '500' }).row;
  assert.equal(addEntry(F.LEDGER, income, { receipt: null }).message, 'finance: L-0009 income 500.00 DKK, First sales (CEO, Factory Control)');
});

test('ACC-2-2: the first entry of an empty ledger is L-0001; the next id follows the highest', () => {
  const { row } = check({});
  assert.equal(addEntry(F.EMPTY_LEDGER, row, { receipt: null }).id, 'L-0001');
  assert.equal(addEntry(F.LEDGER_HEADER, row, { receipt: null }).text, `${F.LEDGER_HEADER}\nL-0001,2026-12-20,expense,ai-tools,Claude Pro,Anthropic,US,149.00,DKK,149.00,0.00,,monthly,,confirmed,ceo,\n`, 'a missing final newline is added first');
  const gap = F.ledgerText([F.ROWS[0], { ...F.ROWS[1], id: 'L-0041' }]);
  assert.equal(addEntry(gap, row, { receipt: null }).id, 'L-0042', 'ids are never reused');
  assert.equal(addEntry(F.ledgerText([F.ROWS[0]]).trimEnd(), row, { receipt: null }).text.split('\n').length, 4, 'no final newline: still one row per line');
});

test('ACC-2-2: a receipt goes to company/finance/receipts/<year>/<id>-<slug of the description>.<ext>', () => {
  const { row } = check({ description: 'Claude Pro, December' });
  const r = addEntry(F.LEDGER, row, { receipt: { name: 'IMG 0042.PDF', type: 'application/pdf' } });
  assert.equal(r.receiptPath, 'company/finance/receipts/2026/L-0009-claude-pro-december.pdf');
  assert.equal(parseLedger(r.text, CATS).entries.at(-1).receipt, r.receiptPath, 'the row points to it');
  for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/heic', 'heic']]) {
    assert.match(addEntry(F.LEDGER, row, { receipt: { name: 'x', type } }).receiptPath, new RegExp(`\\.${ext}$`), type);
  }
  const odd = check({ description: 'Øl & café — "team" lunch!', date: '2025-06-01' }).row;
  const p = addEntry(F.LEDGER, odd, { receipt: { name: 'a.jpg', type: 'image/jpeg' } }).receiptPath;
  assert.match(p, /^company\/finance\/receipts\/2025\/L-0009-[a-z0-9]+(-[a-z0-9]+)*\.jpg$/, `a safe file name: ${p}`);
  assert.match(p, /^company\/finance\/receipts\/\d{4}\/[A-Za-z0-9][A-Za-z0-9._-]*$/, 'as check-ledger.py requires');
});

// ---------- ACC-2-4 / UX note 4 confirming ----------

test('ACC-2-4: confirming one entry changes only its line: the amounts, "confirmed", the source kept, a note added', () => {
  const r = confirmEntries(F.LEDGER, [{ id: 'L-0004', amount_dkk: '140.12', vat_dkk: '0.00', date: '2026-12-04' }], { today: F.TODAY });
  const before = F.LEDGER.split('\n'), after = r.text.split('\n');
  assert.equal(after.length, before.length);
  const changed = after.map((l, i) => (l === before[i] ? null : i)).filter(i => i !== null);
  assert.deepEqual(changed, [4], 'only the line of L-0004');
  const e = parseLedger(r.text, CATS).entries.find(x => x.id === 'L-0004');
  assert.deepEqual(pick(e, ['date', 'amount', 'currency', 'amount_dkk', 'vat_dkk', 'status', 'source']),
    { date: '2026-12-04', amount: 2000, currency: 'USD', amount_dkk: 14012, vat_dkk: 0, status: 'confirmed', source: 'finance-controller' });
  assert.ok(e.note.startsWith('price page 2026-12-20, 1 USD = 6.9 DKK'), 'the agent\'s note is kept');
  assert.match(e.note, /confirmed by the CEO 2026-12-20/);
  assert.match(r.message, /^finance: .*L-0004/);
});

test('ACC-2-4: confirming a DKK entry with a new amount changes amount too (they must match)', () => {
  const text = F.ledgerText([{ ...F.ROWS[0], status: 'estimate', source: 'finance-controller', note: 'price page 2026-12-01' }]);
  const r = confirmEntries(text, [{ id: 'L-0001', amount_dkk: '125.00' }], { today: F.TODAY });
  const e = parseLedger(r.text, CATS).entries[0];
  assert.deepEqual([e.amount, e.amount_dkk, e.vat_dkk, e.status], [12500, 12500, 2400, 'confirmed']);
});

test('ACC-2-4: confirming with a receipt sets its path on the row', () => {
  const r = confirmEntries(F.LEDGER, [{ id: 'L-0004', receipt: { name: 'r.pdf', type: 'application/pdf' } }], { today: F.TODAY });
  assert.equal(r.receiptPaths['L-0004'], 'company/finance/receipts/2026/L-0004-claude-pro-december.pdf');
  assert.equal(parseLedger(r.text, CATS).entries.find(x => x.id === 'L-0004').receipt, r.receiptPaths['L-0004']);
});

test('UX note 4: confirmGroups finds unconfirmed entries of the same supplier and amount', () => {
  const groups = confirmGroups(entries());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].supplier, 'Anthropic');
  assert.deepEqual([...groups[0].ids].sort(), ['L-0002', 'L-0003', 'L-0004']);
  const one = parseLedger(F.ledgerText([F.ROWS[1], F.ROWS[0]]), CATS).entries;
  assert.deepEqual(confirmGroups(one), [], 'one unconfirmed entry is not a group');
  const other = parseLedger(F.ledgerText([F.ROWS[1], { ...F.ROWS[2], amount: '25.00', amount_dkk: '172.50' }]), CATS).entries;
  assert.deepEqual(confirmGroups(other), [], 'a different amount is not the same cost');
});

test('UX note 4: "Confirm all" confirms the whole group in one change, amounts as recorded', () => {
  const r = confirmEntries(F.LEDGER, ['L-0002', 'L-0003', 'L-0004'].map(id => ({ id })), { today: F.TODAY });
  const list = parseLedger(r.text, CATS).entries;
  for (const id of ['L-0002', 'L-0003', 'L-0004']) {
    const e = list.find(x => x.id === id);
    assert.deepEqual([e.status, e.amount_dkk, e.source], ['confirmed', 13800, 'finance-controller'], id);
    assert.match(e.note, /confirmed by the CEO 2026-12-20/, id);
  }
  assert.equal(summarise(list, YEAR).unconfirmed.count, 0);
  for (const id of ['L-0002', 'L-0004']) assert.ok(r.message.includes(id) || r.message.includes('L-0002 to L-0004') || /3 entries/.test(r.message), `the message names what changes: ${r.message}`);
  assert.match(r.message, /^finance: /);
});

// ---------- ACC-2-2 the binary receipt commit (js/github.js) ----------

// A recording fake of the GitHub API behind fetch (fetch is not the unit under test: GitHub.commit is).
function fakeGitHub() {
  const calls = [];
  const reply = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), path = u.pathname.replace('/repos/o/Factory', ''), method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, body });
    if (method === 'GET' && path === '/git/ref/heads/main') return reply(200, { object: { sha: 'c0' } });
    if (method === 'GET' && path === '/git/commits/c0') return reply(200, { sha: 'c0', tree: { sha: 't0' } });
    if (method === 'POST' && path === '/git/blobs') return reply(201, { sha: `b${calls.filter(c => c.path === '/git/blobs').length}` });
    if (method === 'POST' && path === '/git/trees') return reply(201, { sha: 't1' });
    if (method === 'POST' && path === '/git/commits') return reply(201, { sha: 'c1' });
    if (method === 'PATCH' && path === '/git/refs/heads/main') return reply(200, { object: { sha: 'c1' } });
    return reply(404, { message: `no route ${method} ${path}` });
  };
  return calls;
}
const PNG_B64 = F.png(4, 4).toString('base64');

test('ACC-2-2: a receipt is committed as a base64 blob first, then put in the tree by its sha, with the ledger, in one commit', async () => {
  const saved = globalThis.fetch;
  try {
    const calls = fakeGitHub();
    const gh = new GitHub({ token: 't', owner: 'o', repo: 'Factory', api: 'https://api.github.com' });
    const ledger = F.LEDGER + 'L-0009,…\n';
    await gh.commit('main', { 'company/finance/ledger.csv': ledger, 'company/finance/receipts/2026/L-0009-claude-pro.png': { base64: PNG_B64 } }, 'finance: L-0009 expense 149.00 DKK, Claude Pro (CEO, Factory Control)');
    const blobs = calls.filter(c => c.method === 'POST' && c.path === '/git/blobs');
    assert.equal(blobs.length, 1, 'one blob: the receipt');
    assert.deepEqual(blobs[0].body, { content: PNG_B64, encoding: 'base64' });
    const treeAt = calls.findIndex(c => c.method === 'POST' && c.path === '/git/trees');
    assert.ok(calls.indexOf(blobs[0]) < treeAt, 'the blob is made before the tree');
    const tree = calls[treeAt].body;
    assert.equal(tree.base_tree, 't0');
    const items = Object.fromEntries(tree.tree.map(i => [i.path, i]));
    assert.deepEqual(items['company/finance/receipts/2026/L-0009-claude-pro.png'], { path: 'company/finance/receipts/2026/L-0009-claude-pro.png', mode: '100644', type: 'blob', sha: 'b1' });
    assert.deepEqual(items['company/finance/ledger.csv'], { path: 'company/finance/ledger.csv', mode: '100644', type: 'blob', content: ledger }, 'text files as before');
    const commits = calls.filter(c => c.method === 'POST' && c.path === '/git/commits');
    assert.equal(commits.length, 1, 'one commit');
    assert.deepEqual(commits[0].body, { message: 'finance: L-0009 expense 149.00 DKK, Claude Pro (CEO, Factory Control)', tree: 't1', parents: ['c0'] });
    assert.equal(calls.filter(c => c.method === 'PATCH').length, 1);
  } finally { globalThis.fetch = saved; }
});

test('ACC-2-2: text-only commits are unchanged: no blob request, content inline', async () => {
  const saved = globalThis.fetch;
  try {
    const calls = fakeGitHub();
    const gh = new GitHub({ token: 't', owner: 'o', repo: 'Factory', api: 'https://api.github.com' });
    await gh.commit('main', { 'company/org.json': '{}\n', 'old.md': null }, 'chore: x');
    assert.equal(calls.filter(c => c.path === '/git/blobs').length, 0);
    assert.deepEqual(calls.find(c => c.path === '/git/trees').body.tree, [
      { path: 'company/org.json', mode: '100644', type: 'blob', content: '{}\n' }, { path: 'old.md', mode: '100644', type: 'blob', sha: null }]);
  } finally { globalThis.fetch = saved; }
});

// ---------- ACC-2-5 / ACC-4 privacy, offline, look ----------

const APP = read('js/app.js');
const ACC_SRC = acc.missing ? '' : read('js/accounting.js');

test('ACC-4-2: js/accounting.js keeps nothing in browser storage', () => {
  assert.ok(!acc.missing, 'js/accounting.js exists');
  assert.doesNotMatch(ACC_SRC, /localStorage|sessionStorage|indexedDB|caches\.|document\.cookie/);
});

test('ACC-4-2: the app stores only its connection settings in localStorage, never figures', () => {
  const writes = [...APP.matchAll(/localStorage\.setItem\(([^,]+),/g)].map(m => m[1].trim());
  assert.deepEqual([...new Set(writes)], ['CFG_KEY'], 'one key, the GitHub connection');
  assert.doesNotMatch(APP, /sessionStorage|indexedDB/);
});

test('ACC-4-2: the service worker caches version v10 with js/accounting.js, and never GitHub responses', () => {
  const sw = read('sw.js');
  assert.match(sw, /const CACHE = 'factory-control-v10';/);
  const shell = (/const SHELL = \[([\s\S]*?)\];/.exec(sw) || [])[1] || '';
  assert.match(shell, /'(\.\/)?js\/accounting\.js'/);
  assert.doesNotMatch(shell, /ledger|finance|https?:/, 'only the app\'s own files');
  assert.match(sw, /url\.origin !== self\.location\.origin\) return;/, 'other origins (the GitHub API) go straight to the network');
});

test('ACC-2-5: the app never writes subscriptions.csv, categories.json or tax-rules.json', () => {
  const src = APP + ACC_SRC;
  for (const f of ['subscriptions.csv', 'categories.json', 'tax-rules.json']) {
    for (const m of src.matchAll(new RegExp(`commit\\([^;]*${f.replace('.', '\\.')}`, 'g'))) assert.fail(`${f} is committed: ${m[0].slice(0, 80)}`);
  }
});

test('ACC-2-6: receipts are read through the API, never through a raw.githubusercontent link', () => {
  assert.doesNotMatch(APP + ACC_SRC, /raw\.githubusercontent|[?&]token=/);
});

test('ACC-4-3: no new network hosts: js/accounting.js talks to nothing', () => {
  assert.doesNotMatch(ACC_SRC, /['"`]https?:\/\/(?!github\.com)[a-z0-9-]+(\.[a-z0-9-]+)+/i, 'no URL of another host');
  assert.doesNotMatch(ACC_SRC, /\bimport\s[^;]*from\s*['"]https?:/);
});

// ACC-5-18: the new --out token and the contrast of the pairs the screen adds (WCAG 2.2, computed from the tokens).
const CSS = read('css/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const hex = v => { const h = v.trim().toLowerCase().replace(/^#/, ''); return '#' + (h.length === 3 ? [...h].map(c => c + c).join('') : h); };
function tokens() {
  const root = (/:root\s*\{([^}]*)\}/.exec(CSS) || [])[1] || '';
  const out = {};
  for (const [, name, value] of root.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+)/g)) {
    const ld = /^light-dark\(\s*([^,]+),\s*([^)]+)\)$/.exec(value.trim());
    if (ld) out[name] = { light: hex(ld[1]), dark: hex(ld[2]) };
  }
  return out;
}
const lum = h => {
  const c = [1, 3, 5].map(i => parseInt(hex(h).slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('ACC-5-18: the new --out token is #5a55b5 in light mode and #a9a6f0 in dark mode', () => {
  assert.deepEqual(tokens().out, { light: '#5a55b5', dark: '#a9a6f0' });
});

test('ACC-5-18 / ACC-4-1: every new colour pair passes WCAG 2.2 AA in light and dark mode, as the design says', () => {
  const t = tokens(), bad = [];
  const PAIRS = [['out', 'bg', 6.17, 8.37, 3], ['out', 'soft', 5.70, 7.60, 3], ['acc', 'bg', 6.02, 9.65, 3], ['acc', 'soft', 5.56, 8.76, 3],
    ['warn', 'soft', 5.85, 10.01, 3], ['bad', 'soft', 6.04, 7.43, 3], ['edge', 'bg', 3.92, 3.97, 3],
    ['ok', 'bg', 5.34, 10.73, 4.5], ['ok', 'soft', 4.93, 9.75, 4.5], ['bad', 'bg', 6.54, 8.19, 4.5]];
  for (const [fg, bg, light, dark, min] of PAIRS) {
    for (const [mode, want] of [['light', light], ['dark', dark]]) {
      const a = t[fg]?.[mode], b = t[bg]?.[mode];
      if (!a || !b) { bad.push(`--${fg} on --${bg} (${mode}): token missing`); continue; }
      const r = ratio(a, b);
      if (r < min) bad.push(`--${fg} on --${bg} (${mode}): ${r.toFixed(2)} < ${min}`);
      if (Math.abs(r - want) > 0.05) bad.push(`--${fg} on --${bg} (${mode}): ${r.toFixed(2)}, the design says ${want}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('ACC-5-6: money out differs from money in by more than hue: a striped --out fill with an --out border', () => {
  assert.match(CSS, /repeating-linear-gradient\(\s*135deg\s*,\s*var\(--out\)[^;}]*color-mix\(in srgb\s*,\s*var\(--out\)/);
  assert.match(CSS, /border\s*:\s*1px solid var\(--out\)/);
});

// ---------- real data: the app accepts exactly what Factory's scripts/check-ledger.py accepts ----------

const CHECKER = 'scripts/check-ledger.py';
// Runs Factory's checker on a temporary Factory root holding the given finance files. Returns its problem lines.
function checker(files) {
  readFactory(CHECKER); // fails clearly when FACTORY_DIR has no checker
  const root = mkdtempSync(join(tmpdir(), 'fc-ledger-'));
  const all = { 'company/finance/categories.json': F.CATEGORIES_JSON, 'company/finance/subscriptions.csv': F.SUBSCRIPTIONS, 'company/finance/ledger.csv': F.EMPTY_LEDGER, ...files };
  for (const [p, text] of Object.entries(all)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
  const r = spawnSync('python3', ['-B', join(FACTORY, CHECKER), '--root', root], { encoding: 'utf8' });
  if (r.error) throw r.error;
  return { ok: r.status === 0, problems: r.stderr.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('Accounting files')) };
}
const ledgerLines = problems => [...new Set(problems.map(p => /^ledger\.csv line (\d+)/.exec(p)?.[1]).filter(Boolean).map(Number))].sort((a, b) => a - b);

test('ACC-1-2 (real data): the fixture files are valid for Factory\'s check-ledger.py', needsFactory(CHECKER), () => {
  const r = checker({ 'company/finance/ledger.csv': F.LEDGER, 'company/finance/tax-rules.json': F.TAX_RULES, [F.RECEIPT_L5]: F.RECEIPT_L5_BYTES });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});

test('ACC-1-2 (real data): the fixed category list is Factory\'s categories.json', needsFactory('company/finance/categories.json'), () => {
  assert.deepEqual(JSON.parse(readFactory('company/finance/categories.json')), { categories: F.CATEGORIES });
});

test('ACC-1-2 (real data): the ledger header is Factory\'s', needsFactory('company/finance/ledger.csv'), () => {
  assert.equal(readFactory('company/finance/ledger.csv').split('\n')[0].replace(/\r$/, ''), F.LEDGER_HEADER);
  assert.equal(readFactory('company/finance/subscriptions.csv').split('\n')[0].replace(/\r$/, ''), F.SUBSCRIPTIONS_HEADER);
});

test('ACC-1-2 (real data): Factory\'s own ledger and plans read with no problems', needsFactory('company/finance/ledger.csv'), () => {
  assert.deepEqual(parseLedger(readFactory('company/finance/ledger.csv'), JSON.parse(readFactory('company/finance/categories.json')).categories).problems, []);
  assert.doesNotThrow(() => parseSubscriptions(readFactory('company/finance/subscriptions.csv')));
});

// One row per case. good: check-ledger.py accepts it. Ids rise by 10, so a case can use a free id below the last one.
const BASE = { date: '2026-12-01', kind: 'expense', category: 'software', description: 'Tool', supplier: 'Example', supplier_country: 'US', amount: '10.00',
  currency: 'USD', amount_dkk: '69.00', vat_dkk: '0.00', product: '', recurring: 'none', receipt: '', status: 'confirmed', source: 'ceo', note: '' };
const CASES = [
  ['good', {}], ['good: DKK with VAT', { currency: 'DKK', amount: '125.00', amount_dkk: '125.00', vat_dkk: '25.00', supplier_country: 'DK' }],
  ['good: an estimate with a note', { status: 'estimate', source: 'finance-controller', note: 'price page 2026-12-01' }],
  ['good: imported', { source: 'import:dinero' }], ['good: a receipt that exists', { receipt: 'company/finance/receipts/2026/L-0050-tool.pdf' }],
  ['good: a product', { product: 'tidy-tasks' }], ['good: income', { kind: 'income', category: 'other-income' }],
  ['good: quotes and commas', { description: 'Tool, "pro"', supplier: 'Shop, Aarhus' }], ['good: monthly', { recurring: 'monthly' }],
  ['good: a date note', { note: 'checked 2026-12-01, rate 6.9' }], ['good: GBP', { currency: 'GBP' }],
  ['bad: date 2026-13-01', { date: '2026-13-01' }], ['bad: date 2026-02-30', { date: '2026-02-30' }], ['bad: date 20261201', { date: '20261201' }],
  ['bad: kind refund', { kind: 'refund' }], ['bad: category food', { category: 'food' }], ['bad: an income type on money out', { category: 'sales' }],
  ['bad: country USA', { supplier_country: 'USA' }], ['bad: amount 12.5', { amount: '12.5' }], ['bad: amount -5.00', { amount: '-5.00' }],
  ['bad: amount 1,234.00', { amount: '1,234.00' }], ['bad: no amount', { amount: '' }], ['bad: currency XYZ', { currency: 'XYZ' }],
  ['bad: amount_dkk abc', { amount_dkk: 'abc' }], ['bad: VAT over the amount', { vat_dkk: '70.00' }],
  ['bad: DKK amounts differ', { currency: 'DKK', amount: '10.00', amount_dkk: '11.00' }], ['bad: product Tidy Tasks', { product: 'Tidy Tasks' }],
  ['bad: recurring weekly', { recurring: 'weekly' }], ['bad: receipt outside receipts/YYYY', { receipt: 'receipts/x.pdf' }],
  ['bad: status maybe', { status: 'maybe' }], ['bad: source agent', { source: 'agent' }], ['bad: an estimate with no note', { status: 'estimate', source: 'finance-controller' }],
  ['bad: no description', { description: '' }], ['bad: no supplier', { supplier: ' ' }], ['bad: no status', { status: '' }],
  ['bad: a card number', { note: 'card 4111 1111 1111 1111' }], ['bad: an IBAN', { supplier: 'DK5000400440116243' }], ['bad: a CPR number', { description: 'for 010190-1234' }],
  ['bad: id L-12', { id: 'L-12' }], ['bad: a used id', { id: 'L-0010' }], ['bad: out of order', { id: 'L-0015' }],
  ['bad: 16 fields', 'L-0999,2026-12-01,expense,software,Tool,Example,US,10.00,USD,69.00,0.00,,none,,confirmed,ceo'], ['bad: an empty line', ''],
  ['good: a note over two lines (last, so line numbers above are the same counted either way)', { note: 'one\ntwo' }]
];

test('ACC-1-2 (real data): parseLedger refuses exactly the rows check-ledger.py refuses', needsFactory(CHECKER), () => {
  const lines = CASES.map(([, c], i) => (typeof c === 'string' ? c : F.ledgerLine({ ...BASE, id: `L-${String(10 * (i + 1)).padStart(4, '0')}`, ...c })));
  const text = [F.LEDGER_HEADER, ...lines].join('\n') + '\n';
  const r = checker({ 'company/finance/ledger.csv': text, 'company/finance/receipts/2026/L-0050-tool.pdf': '%PDF-1.4\n' });
  const theirs = ledgerLines(r.problems);
  const expectedBad = CASES.map(([name], i) => [name, i + 2]).filter(([name]) => name.startsWith('bad')).map(([, line]) => line);
  assert.deepEqual(theirs, expectedBad, `the cases are what check-ledger.py says (its problems: ${r.problems.join(' | ')})`);
  const ours = parseLedger(text, CATS);
  const mine = [...new Set(ours.problems.map(p => p.line))].sort((a, b) => a - b);
  const names = l => l.map(n => CASES[n - 2]?.[0] ?? `line ${n}`);
  assert.deepEqual(names(mine), names(theirs), 'the app refuses the same lines');
  const goodIds = CASES.map(([name, c], i) => (name.startsWith('good') ? (c.id || `L-${String(10 * (i + 1)).padStart(4, '0')}`) : null)).filter(Boolean);
  assert.deepEqual(ours.entries.map(e => e.id), goodIds, 'and keeps every other row');
});

test('ACC-1-4 (real data): parseTaxRules reports a problem exactly when check-ledger.py does', needsFactory(CHECKER), () => {
  const T = F.TAX_RULES_OBJ;
  const variants = {
    valid: T, 'no notes': { ...T, notes: undefined }, 'an extra key': { ...T, extra: 1 }, 'status registered': { ...T, status: 'registered' },
    'status aps': { ...T, status: 'aps' }, 'checked yesterday': { ...T, checked: 'yesterday' }, 'rate 25': { ...T, vat: { ...T.vat, rate: 25 } },
    'registered "no"': { ...T, vat: { ...T.vat, registered: 'no' } }, 'a source over http': { ...T, vat: { ...T.vat, sources: ['http://skat.dk/'] } },
    'no source, no ASSUMPTION': { ...T, estimates: [{ ...T.estimates[0], sources: [] }] }, 'applies_to income': { ...T, estimates: [{ ...T.estimates[0], applies_to: 'income' }] },
    'a repeated estimate id': { ...T, estimates: [T.estimates[0], T.estimates[0]] }, 'an estimate key missing': { ...T, estimates: [{ ...T.estimates[0], note: undefined }] },
    'no estimates': { ...T, estimates: [] }, 'a vat key missing': { ...T, vat: { ...T.vat, threshold_window: undefined } }, 'a rate of 1': { ...T, estimates: [{ ...T.estimates[0], rate: 1 }] },
    'empty notes line': { ...T, notes: [''] }
  };
  const disagree = [];
  for (const [name, obj] of Object.entries(variants)) {
    const text = JSON.stringify(obj, null, 2) + '\n';
    const theirs = checker({ 'company/finance/tax-rules.json': text }).ok;
    const ours = parseTaxRules(text).problems.length === 0;
    if (theirs !== ours) disagree.push(`${name}: check-ledger.py ${theirs ? 'accepts' : 'refuses'}, the app ${ours ? 'accepts' : 'refuses'}`);
  }
  assert.deepEqual(disagree, []);
});

test('ACC-2-2 (real data): a ledger after adding and confirming entries is still valid for check-ledger.py', needsFactory(CHECKER), () => {
  const { row } = check({ description: 'Keyboard, "pro" edition', note: 'two\nlines', amount: '149,50', supplier_country: 'DK', vat_dkk: '29,90' });
  const added = addEntry(F.LEDGER, row, { receipt: { name: 'r.png', type: 'image/png' } });
  const confirmed = confirmEntries(added.text, [{ id: 'L-0004', amount_dkk: '140.12' }, { id: 'L-0002' }, { id: 'L-0003', receipt: { name: 'x.pdf', type: 'application/pdf' } }], { today: F.TODAY });
  const r = checker({ 'company/finance/ledger.csv': confirmed.text, [F.RECEIPT_L5]: F.RECEIPT_L5_BYTES, [added.receiptPath]: 'png', [confirmed.receiptPaths['L-0003']]: '%PDF' });
  assert.deepEqual(r.problems, []);
});

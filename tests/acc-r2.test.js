// ACC-R2: the code review's findings R-1..R-7 on the Accounting tab (round 2). Pure-function checks of js/accounting.js;
// the app-level ones (R-4 confirm re-check, R-5 lost response, R-6's note, R-7 HEIC receipts) are in tests/e2e.mjs.
// Invented figures only (tests/accounting-fixtures.mjs style). The real-data tests run Factory's scripts/check-ledger.py
// and Python's csv module, like tests/accounting.test.js.
//
// ASSUMPTIONS these tests make (R-1, "Each month"):
//   - It starts from the current plans in subscriptions.csv (summarise's `plans`). A ledger payment belongs to a current
//     plan when its supplier is the plan's supplier or starts with it as a word ("Example AI Ireland, Limited" is
//     "Example AI"), or when its description names the plan ("Office Suite Personal, 12 months" bought from a reseller).
//     Payments that belong to a current plan are not counted on their own: the plan stands for them, so the payments of
//     the plan before an upgrade are superseded. Only monthly or yearly payments that belong to no current plan are
//     added, as before (the latest of each cost in 45 days; yearly ones ÷ 12).
//   - A plan's DKK: a price in DKK is used as it is (Danish prices include VAT). A price in another currency is without
//     VAT, as the supplier's price page shows it: price × the DKK rate of the plan's latest payment (amount_dkk ÷ amount),
//     × (amount_dkk ÷ (amount_dkk − vat_dkk)) when that payment had VAT. Yearly plans ÷ 12.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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
const parseCsv = fn('parseCsv'), parseLedger = fn('parseLedger'), parseSubscriptions = fn('parseSubscriptions'), currentPlans = fn('currentPlans');
const summarise = fn('summarise'), taxView = fn('taxView'), validateEntry = fn('validateEntry'), addEntry = fn('addEntry');
const CATS = F.CATEGORIES;
const subs = rows => [F.SUBSCRIPTIONS_HEADER, ...rows.map(F.csvLine)].join('\n') + '\n';
const recurring = (ledgerRows, planRows, today = F.TODAY) => {
  const { entries, problems } = parseLedger(F.ledgerText(ledgerRows), CATS);
  assert.deepEqual(problems, [], 'the fixture reads cleanly');
  return summarise(entries, { from: null, to: null, today, plans: currentPlans(parseSubscriptions(subs(planRows)), today) }).recurring;
};

// ---------- R-1 "Each month" ----------

// An AI plan billed by the supplier's Irish company with Danish VAT: Studio Pro, then an upgrade to Studio Max on 10 Dec
// with a credit for the unused Pro days. Rate 7.50 DKK per EUR, 25% VAT on every payment.
const AI = { kind: 'expense', category: 'ai-tools', supplier: 'Example AI Ireland, Limited', supplier_country: 'IE', currency: 'EUR', recurring: 'monthly',
  status: 'confirmed', source: 'ceo' };
const R1_LEDGER = [
  { id: 'L-0001', date: '2026-09-01', kind: 'expense', category: 'software', description: 'Office Suite Personal, 12 months (bought with the laptop)', supplier: 'Laptop Shop',
    supplier_country: 'DK', amount: '480.00', currency: 'DKK', amount_dkk: '480.00', vat_dkk: '96.00', recurring: 'yearly', status: 'confirmed', source: 'ceo' },
  { ...AI, id: 'L-0002', date: '2026-11-01', description: 'Studio Pro, 1 Nov to 1 Dec 2026', amount: '25.00', amount_dkk: '187.50', vat_dkk: '37.50' },
  { ...AI, id: 'L-0003', date: '2026-12-01', description: 'Studio Pro, 1 Dec 2026 to 1 Jan 2027', amount: '25.00', amount_dkk: '187.50', vat_dkk: '37.50' },
  { ...AI, id: 'L-0004', date: '2026-12-10', description: 'Studio Max, 10 Dec 2026 to 10 Jan 2027 (upgrade from Studio Pro, credit for the unused days)',
    amount: '110.00', amount_dkk: '825.00', vat_dkk: '165.00' },
  { id: 'L-0005', date: '2026-12-05', kind: 'expense', category: 'hosting', description: 'Hosting, December', supplier: 'Example Hosting', supplier_country: 'IE',
    amount: '5.00', currency: 'EUR', amount_dkk: '37.30', vat_dkk: '0.00', recurring: 'monthly', status: 'confirmed', source: 'ceo' }
];
const R1_PLANS = [
  ['Example AI', 'Studio Pro', '20.00', 'EUR', 'monthly', '2026-11-01', '2026-12-09', '', 'confirmed', 'EUR 20.00 a month without VAT'],
  ['Example AI', 'Studio Max', '100.00', 'EUR', 'monthly', '2026-12-10', '', '', 'confirmed', 'EUR 100.00 a month without VAT'],
  ['Officesoft', 'Office Suite Personal', '480.00', 'DKK', 'yearly', '2026-09-01', '2027-08-31', '', 'estimate', 'bought from a reseller'],
  ['Example CI', 'Free', '0.00', 'USD', 'monthly', '2026-01-01', '', '', 'confirmed', '500 build minutes a month']
];

test('ACC-R2-1: "Each month" starts from the current plans: an upgrade inside the 45 days counts once, at the new plan\'s price with VAT', () => {
  const r = recurring(R1_LEDGER, R1_PLANS);
  // Studio Max: 100.00 EUR × 7.50 × 1.25 = 937.50; Office Suite: 480.00 ÷ 12 = 40.00; hosting (no plan): 37.30.
  assert.equal(r.perMonth, 93750 + 4000 + 3730, `got ${r.perMonth} from ${JSON.stringify(r.items.map(i => [i.supplier, i.description, i.perMonth]))}`);
  const max = r.items.filter(i => /Studio Max/.test(`${i.description}`) && !/upgrade/.test(i.description));
  assert.equal(max.length, 1, 'Studio Max once');
  assert.equal(max[0].perMonth, 93750, 'its full price with VAT, not the payment with the credit');
  assert.ok(!r.items.some(i => /^Studio Pro\b/.test(i.description)), 'the Pro payments are superseded by the upgrade');
  assert.ok(!r.items.some(i => /upgrade/.test(i.description)), 'the upgrade payment belongs to the Max plan, not a cost of its own');
  assert.equal(r.items.filter(i => i.supplier === 'Example Hosting').length, 1, 'a cost with no plan still counts');
});

test('ACC-R2-1: a plan bought from a reseller counts once: the payment names the plan', () => {
  const r = recurring([R1_LEDGER[0]], [R1_PLANS[2]]);
  assert.equal(r.perMonth, 4000, '480.00 a year, which already includes the VAT the payment shows');
  assert.equal(r.items.length, 1);
});

// Changed by R-8 (round 3): a payment belongs to a plan only when it names the plan (or is a proration of it).
test('ACC-R2-1 / ACC-R3-1: a payment under the supplier\'s legal name that names the plan belongs to it', () => {
  const row = { ...AI, id: 'L-0001', date: '2026-12-10', description: 'Studio Max, December', amount: '125.00', amount_dkk: '937.50', vat_dkk: '187.50' };
  const r = recurring([row], [R1_PLANS[1]]);
  assert.equal(r.perMonth, 93750);
  assert.equal(r.items.length, 1);
});

test('ACC-R2-1: the first round\'s fixtures still give 288 DKK a month', () => {
  const { entries } = parseLedger(F.LEDGER, CATS);
  const r = summarise(entries, { from: null, to: null, today: F.TODAY, plans: currentPlans(parseSubscriptions(F.SUBSCRIPTIONS), F.TODAY) }).recurring;
  assert.equal(r.perMonth, F.EXPECT.recurring);
});

// ---------- R-8 (round 3) another cost from a plan's supplier ----------
// ASSUMPTION (R-8): a payment belongs to a plan only when its description names the plan, or it is a proration of that
// plan (an upgrade, a downgrade or a credit for unused days). Any other monthly or yearly payment from the same supplier
// is a cost of its own and is added. The payments of the plan before an upgrade still count as the new plan (R-1).
const usage = (id, date, description, dkk, recurring = 'monthly') => ({ ...AI, id, date, description, currency: 'DKK', amount: dkk, amount_dkk: dkk, vat_dkk: '0.00', recurring });
const STUDIO = ['Example AI', 'Studio Pro', '150.00', 'DKK', 'monthly', '2026-09-01', '', '', 'confirmed', 'invented price'];

test('ACC-R3-1 (R-8): a separate monthly cost from a plan\'s supplier is added: a 150 DKK plan and 300 DKK of API usage are 450 DKK', () => {
  const r = recurring([usage('L-0001', '2026-11-05', 'Studio Pro, November', '150.00'), usage('L-0002', '2026-11-05', 'API usage, November', '280.00'),
    usage('L-0003', '2026-12-05', 'Studio Pro, December', '150.00'), usage('L-0004', '2026-12-05', 'API usage, December', '300.00')], [STUDIO]);
  assert.equal(r.perMonth, 45000, `got ${r.perMonth} from ${JSON.stringify(r.items.map(i => [i.supplier, i.description, i.perMonth]))}`);
  assert.equal(r.items.filter(i => i.fromPlans).length, 1, 'the plan once');
  assert.deepEqual(r.items.filter(i => !i.fromPlans).map(i => [i.description, i.perMonth]), [['API usage, December', 30000]], 'the latest API usage');
});

test('ACC-R3-1 (R-8): a yearly add-on from the plan\'s supplier is added too (÷ 12)', () => {
  const r = recurring([usage('L-0001', '2026-12-05', 'Studio Pro, December', '150.00'), usage('L-0002', '2026-10-01', 'Extra storage, 12 months', '1200.00', 'yearly')], [STUDIO]);
  assert.equal(r.perMonth, 15000 + 10000);
});

test('ACC-R3-1 (R-8): the R-1 upgrade still counts once, and other usage from that supplier is added', () => {
  const r = recurring([...R1_LEDGER, { ...AI, id: 'L-0006', date: '2026-12-12', description: 'API usage, November', amount: '40.00', amount_dkk: '300.00', vat_dkk: '60.00' }], R1_PLANS);
  assert.equal(r.perMonth, 93750 + 4000 + 3730 + 30000, `got ${r.perMonth} from ${JSON.stringify(r.items.map(i => [i.supplier, i.description, i.perMonth]))}`);
  assert.ok(!r.items.some(i => /^Studio Pro\b/.test(i.description) || /upgrade/.test(i.description)), 'the Pro payments and the upgrade are still the Max plan');
});

test('ACC-R3-1 (R-8): the plan is not counted twice when its own payment does not repeat', () => {
  const r = recurring([usage('L-0001', '2026-12-05', 'Studio Pro, December', '150.00'), usage('L-0002', '2026-12-06', 'API usage, one-off top-up', '500.00', 'none')], [STUDIO]);
  assert.equal(r.perMonth, 15000, 'a one-off payment is not a monthly cost');
});

// ---------- R-2 control characters ----------

const CONTROL = { 'U+2028': '\u2028', 'U+2029': '\u2029', 'U+0085': '\u0085', '\\v': '\v', '\\f': '\f', '\\x1c': '\x1c', '\\x1d': '\x1d', '\\x1e': '\x1e',
  '\\x07 (bell)': '\x07', '\\x1b (escape)': '\x1b', '\\x00': '\x00', 'U+009B (C1)': '\u009b', 'U+0080 (C1)': '\u0080' };
const BAD_TEXT = 'Pro' + Object.values(CONTROL).join('x');
const CLEAN_TEXT = 'Pro' + Object.values(CONTROL).map(() => ' ').join('x');
const cleanRow = () => validateEntry({ kind: 'expense', date: F.TODAY, category: 'ai-tools', description: 'Claude Pro', supplier: 'Anthropic', supplier_country: 'US',
  amount: '149.00', currency: 'DKK', recurring: 'monthly', note: '', receipt: null }, { today: F.TODAY, categories: CATS }).row;

test('ACC-R2-2: on writing, every line-breaking or control character in a field becomes a space', () => {
  const row = { ...cleanRow(), description: BAD_TEXT, supplier: `Shop${'\u2028'}Nord`, note: `first\u2029second\u0085third` };
  const r = addEntry(F.LEDGER, row, { receipt: null });
  const added = r.text.slice(F.LEDGER.length);
  for (const [name, c] of Object.entries(CONTROL)) assert.ok(!added.includes(c), `${name} is not written`);
  const back = parseLedger(r.text, CATS);
  assert.deepEqual(back.problems, [], 'the app reads its own row back');
  const e = back.entries.at(-1);
  assert.equal(e.description, CLEAN_TEXT, 'each one became a space');
  assert.equal(e.supplier, 'Shop Nord');
  assert.equal(e.note, 'first second third');
  assert.equal(r.message, `finance: ${r.id} expense 149.00 DKK, ${CLEAN_TEXT} (CEO, Factory Control)`, 'the commit message has none either');
});

test('ACC-R2-2: one character at a time, each written row is one CSV record of 17 fields', () => {
  for (const [name, c] of Object.entries(CONTROL)) {
    const r = addEntry(F.EMPTY_LEDGER, { ...cleanRow(), description: `a${c}b` }, { receipt: null });
    const rows = parseCsv(r.text);
    assert.equal(rows.length, 2, name);
    assert.equal(rows[1].length, 17, name);
    assert.equal(JSON.stringify(rows[1][4]), JSON.stringify('a b'), name);
  }
});

test('ACC-R2-2: tabs and line breaks in free text are written safely (quoted), and read back the same', () => {
  const r = addEntry(F.LEDGER, { ...cleanRow(), description: 'Tool\tone', note: 'line one\nline two\r\nline three' }, { receipt: null });
  const e = parseLedger(r.text, CATS).entries.at(-1);
  assert.ok(e, 'the row reads back');
  assert.ok(/^Tool[\t ]one$/.test(e.description), `a tab is kept or becomes a space: ${JSON.stringify(e.description)}`);
  assert.match(e.note, /^line one\r?\nline two\r?\nline three$/);
});

test('ACC-R2-2: on reading, a row with a raw control character is a problem and is left out of the totals', () => {
  for (const [name, c] of Object.entries(CONTROL)) {
    const text = F.ledgerText([F.ROWS[0], { ...F.ROWS[7], description: `GitHub${c}Team` }]); // written raw, unquoted, as an old app did
    const { entries, problems } = parseLedger(text, CATS);
    assert.deepEqual(entries.map(x => x.id), ['L-0001'], `${name}: only the clean row counts`);
    assert.deepEqual(problems.map(p => p.line), [3], `${name}: line 3 is a problem`);
  }
});

test('ACC-R2-2: a quoted line break in a note is still fine when reading', () => {
  assert.deepEqual(parseLedger(F.LEDGER, CATS).problems, [], 'L-0007 has a two-line note');
});

// Python reads a file the way check-ledger.py does (csv on splitlines(keepends=True)) and prints its rows as JSON.
const PY_ROWS = 'import csv,json,sys\ntext=open(sys.argv[1],encoding="utf-8",newline="").read()\nprint(json.dumps(list(csv.reader(text.splitlines(keepends=True),strict=True))))';
function checkerRun(root) {
  readFactory('scripts/check-ledger.py');
  const r = spawnSync('python3', ['-B', join(FACTORY, 'scripts/check-ledger.py'), '--root', root], { encoding: 'utf8' });
  if (r.error) throw r.error;
  return { ok: r.status === 0, out: r.stderr + r.stdout };
}
function financeRoot(ledger) {
  const root = mkdtempSync(join(tmpdir(), 'fc-r2-'));
  const files = { 'company/finance/categories.json': F.CATEGORIES_JSON, 'company/finance/subscriptions.csv': F.SUBSCRIPTIONS, 'company/finance/ledger.csv': ledger,
    [F.RECEIPT_L5]: F.RECEIPT_L5_BYTES };
  for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); }
  return root;
}

test('ACC-R2-2 (real data): rows written with control characters, tabs and line breaks pass check-ledger.py, and Python reads the same rows as the app', needsFactory('scripts/check-ledger.py'), () => {
  let text = F.LEDGER;
  for (const [name, c] of Object.entries(CONTROL)) text = addEntry(text, { ...cleanRow(), description: `Tool ${name} a${c}b`, note: `x${c}y` }, { receipt: null }).text;
  text = addEntry(text, { ...cleanRow(), description: 'Tool\ttab', note: 'line one\nline two' }, { receipt: null }).text;
  text = addEntry(text, { ...cleanRow(), description: BAD_TEXT, supplier: `Shop\u2028Nord` }, { receipt: null }).text;
  const root = financeRoot(text);
  const check = checkerRun(root);
  assert.equal(check.ok, true, check.out);
  const py = spawnSync('python3', ['-I', '-c', PY_ROWS, join(root, 'company/finance/ledger.csv')], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr);
  assert.deepEqual(JSON.parse(py.stdout), parseCsv(text), 'Python\'s csv and the app\'s parseCsv read the same rows');
  assert.equal(parseLedger(text, CATS).entries.length, F.ROWS.length + Object.keys(CONTROL).length + 2);
});

// ---------- R-3 Unicode digits ----------

const form = changes => validateEntry({ kind: 'expense', date: F.TODAY, category: 'ai-tools', description: 'Claude Pro', supplier: 'Anthropic', supplier_country: 'US',
  amount: '149.00', currency: 'DKK', recurring: 'none', note: '', receipt: null, ...changes }, { today: F.TODAY, categories: CATS });
const toScript = (s, zero) => s.replace(/\d/g, d => String.fromCodePoint(zero + Number(d)));
const SCRIPTS = { fullwidth: 0xff10, 'Arabic-Indic': 0x0660, Devanagari: 0x0966, 'mathematical bold': 0x1d7ce, Bengali: 0x09e6 };

test('ACC-R2-3: card, IBAN and CPR numbers in fullwidth or other Unicode digits are refused in the form', () => {
  const msg = 'This looks like a card or account number. Please leave it out.';
  for (const [script, zero] of Object.entries(SCRIPTS)) {
    for (const [what, text] of [['card', 'Paid with 4111 1111 1111 1111'], ['IBAN', 'IBAN DK5000400440116243'], ['CPR', 'CPR 010190-1234']]) {
      const typed = toScript(text, zero);
      for (const field of ['description', 'supplier', 'note']) assert.equal(form({ [field]: typed }).errors[field], msg, `${script} ${what} in the ${field}: ${typed}`);
    }
  }
});

test('ACC-R2-3: fullwidth letters in an IBAN are caught too (NFKC)', () => {
  assert.ok(form({ note: 'ＤＫ５０００４００４４０１１６２４３' }).errors.note);
});

test('ACC-R2-3: on reading, a row with a card number in Unicode digits is a problem', () => {
  const text = F.ledgerText([F.ROWS[0], { ...F.ROWS[7], note: toScript('card 4111 1111 1111 1111', 0xff10) }]);
  const { entries, problems } = parseLedger(text, CATS);
  assert.deepEqual(entries.map(e => e.id), ['L-0001']);
  assert.deepEqual(problems.map(p => p.line), [3]);
});

test('ACC-R2-3: ordinary text with a few Unicode digits is fine', () => {
  for (const t of ['Café № ３', 'Order ١٢٣٤٥٦', 'price page 2026-12-20, 1 USD = 6.9 DKK', 'Phone +45 12 34 56 78']) assert.deepEqual(form({ note: t }).errors, {}, t);
});

// ---------- R-6 VAT turnover ----------

test('ACC-R2-6: the VAT "Sales" figure counts only sales and subscription income, not grants or other income', () => {
  const income = (id, category, amount) => ({ id, date: '2026-06-01', kind: 'income', category, description: category, supplier: 'Payer', supplier_country: 'DK',
    amount, currency: 'DKK', amount_dkk: amount, vat_dkk: '0.00', recurring: 'none', status: 'confirmed', source: 'ceo' });
  const { entries } = parseLedger(F.ledgerText([income('L-0001', 'sales', '1000.00'), income('L-0002', 'subscriptions', '500.00'),
    income('L-0003', 'grants', '30000.00'), income('L-0004', 'other-income', '200.00')]), CATS);
  const s = summarise(entries, { from: '2026-01-01', to: '2026-12-31', today: F.TODAY });
  assert.equal(s.income, 3170000, 'money in still counts everything');
  const v = taxView(s, JSON.parse(F.TAX_RULES), { year: 2026, last12: s }).vat;
  assert.equal(v.turnover, 150000, '1,000 sales + 500 subscriptions');
  assert.equal(v.percent, 3);
  assert.equal(v.level, 'ok', 'the grant does not push it over the limit');
});

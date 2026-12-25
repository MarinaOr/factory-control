// ACC: invented accounting files in the format of Factory's company/finance/ledger.md, shared by the unit tests and the
// e2e. Every figure, supplier note and date here is made up (this repository is public; compliance test MF-1-1).
// The day the figures are written for: TODAY. "This year" is 2026, "the last 45 days" start on 2026-11-05.
import { deflateSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

export const TODAY = '2026-12-20';

export const LEDGER_HEADER = 'id,date,kind,category,description,supplier,supplier_country,amount,currency,amount_dkk,vat_dkk,product,recurring,receipt,status,source,note';
export const SUBSCRIPTIONS_HEADER = 'supplier,plan,price,currency,period,from,to,product,status,note';
export const COLUMNS = LEDGER_HEADER.split(',');

// The fixed category list (Factory's categories.json; a real-data test checks they are the same).
export const CATEGORIES = [
  ['ai-tools', 'expense', 'AI tools and subscriptions'], ['software', 'expense', 'Software and apps'],
  ['hosting', 'expense', 'Hosting and cloud services'], ['domains', 'expense', 'Domain names'],
  ['hardware', 'expense', 'Computers and equipment'], ['advertising', 'expense', 'Advertising'],
  ['professional-services', 'expense', 'Accountant, lawyer and other advisers'], ['fees', 'expense', 'Bank, payment and store fees'],
  ['education', 'expense', 'Courses and books'], ['office', 'expense', 'Office and supplies'], ['travel', 'expense', 'Travel'],
  ['other-expense', 'expense', 'Other costs'], ['sales', 'income', 'Sales'], ['subscriptions', 'income', 'Subscription income'],
  ['grants', 'income', 'Grants and support'], ['other-income', 'income', 'Other income']
].map(([id, kind, label]) => ({ id, kind, label }));
export const CATEGORIES_JSON = JSON.stringify({ categories: CATEGORIES }, null, 2) + '\n';

// One CSV field / line, RFC 4180 (quoted when it holds a comma, a quote or a line break).
export const csvField = v => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const csvLine = values => values.map(v => csvField(String(v ?? ''))).join(',');
// A ledger row from an object with the column names (missing columns are empty).
export const ledgerLine = row => csvLine(COLUMNS.map(c => row[c] ?? ''));
export const ledgerText = rows => [LEDGER_HEADER, ...rows.map(r => (typeof r === 'string' ? r : ledgerLine(r)))].join('\n') + '\n';

const CLAUDE = { kind: 'expense', category: 'ai-tools', supplier: 'Anthropic', supplier_country: 'US', amount: '20.00', currency: 'USD',
  amount_dkk: '138.00', vat_dkk: '0.00', recurring: 'monthly', status: 'estimate', source: 'finance-controller', note: 'price page 2026-12-20, 1 USD = 6.9 DKK' };
export const RECEIPT_L5 = 'company/finance/receipts/2026/L-0005-hosting-november.pdf';
export const RECEIPT_L5_BYTES = '%PDF-1.4\n% an invented receipt for the tests\n%%EOF\n';

export const ROWS = [
  { id: 'L-0001', date: '2026-11-25', kind: 'expense', category: 'domains', description: 'Domain, one year', supplier: 'Nordic Domains', supplier_country: 'DK',
    amount: '120.00', currency: 'DKK', amount_dkk: '120.00', vat_dkk: '24.00', recurring: 'yearly', status: 'confirmed', source: 'ceo' },
  { ...CLAUDE, id: 'L-0002', date: '2026-10-03', description: 'Claude Pro, October' },
  { ...CLAUDE, id: 'L-0003', date: '2026-11-03', description: 'Claude Pro, November' },
  { ...CLAUDE, id: 'L-0004', date: '2026-12-03', description: 'Claude Pro, December' },
  { id: 'L-0005', date: '2026-11-20', kind: 'expense', category: 'hosting', description: 'Hosting Starter, November', supplier: 'Example Hosting', supplier_country: 'IE',
    amount: '5.00', currency: 'EUR', amount_dkk: '37.30', vat_dkk: '0.00', product: 'tidy-tasks', recurring: 'monthly', receipt: RECEIPT_L5, status: 'confirmed', source: 'ceo' },
  { id: 'L-0006', date: '2026-12-01', kind: 'income', category: 'sales', description: 'First sales, December', supplier: 'App Store', supplier_country: 'US',
    amount: '72.46', currency: 'USD', amount_dkk: '500.00', vat_dkk: '0.00', product: 'tidy-tasks', recurring: 'none', status: 'confirmed', source: 'ceo', note: 'payout' },
  { id: 'L-0007', date: '2025-12-10', kind: 'expense', category: 'hardware', description: 'Keyboard, "quiet" model', supplier: 'Shop "Nord", Aarhus', supplier_country: 'DK',
    amount: '499.95', currency: 'DKK', amount_dkk: '499.95', vat_dkk: '99.99', recurring: 'none', status: 'confirmed', source: 'ceo', note: 'Two lines:\nfirst, then second' },
  { id: 'L-0008', date: '2026-12-15', kind: 'expense', category: 'software', description: 'GitHub Team, December', supplier: 'GitHub', supplier_country: 'US',
    amount: '4.00', currency: 'USD', amount_dkk: '27.60', vat_dkk: '0.00', recurring: 'monthly', status: 'confirmed', source: 'ceo' }
];
export const LEDGER = ledgerText(ROWS);
export const EMPTY_LEDGER = LEDGER_HEADER + '\n';

// What the figures add up to (øre), worked out by hand.
export const EXPECT = {
  year2026: { income: 50000, expenses: 59890, result: -9890, vatPaid: 2400, vatCharged: 0 },
  year2025: { income: 0, expenses: 49995, result: -49995, vatPaid: 9999, vatCharged: 0 },
  allTime: { income: 50000, expenses: 109885, result: -59885, vatPaid: 12399, vatCharged: 0 },
  months2026: { '2026-10': [0, 13800], '2026-11': [0, 29530], '2026-12': [50000, 16560] }, // [money in, money out]; other months 0
  byCategory2026: { 'ai-tools': 41400, domains: 12000, hosting: 3730, software: 2760, sales: 50000 },
  unconfirmed: { count: 3, amount: 41400 },
  // Today: Anthropic 138.00 (L-0004; L-0003 is 47 days old), hosting 37.30, GitHub 27.60, the domain 120.00 / 12, and
  // Design App's 75.00 a month from the plans (no payment recorded).
  recurring: 28790
};

export const SUBSCRIPTION_ROWS = [
  ['Anthropic', 'Claude Pro', '20.00', 'USD', 'monthly', '2026-10-01', '', '', 'estimate', 'price page 2026-12-20'],
  ['GitHub', 'Free', '0.00', 'USD', 'monthly', '2026-01-01', '2026-11-14', '', 'confirmed', '2,000 Actions minutes a month'],
  ['GitHub', 'Team', '4.00', 'USD', 'monthly', '2026-11-15', '', '', 'confirmed', ''],
  ['Example Hosting', 'Starter', '5.00', 'EUR', 'monthly', '2026-11-01', '', 'tidy-tasks', 'confirmed', ''],
  ['Nordic Domains', 'Domain', '120.00', 'DKK', 'yearly', '2026-11-25', '', '', 'confirmed', ''],
  ['Old Tool', 'Basic', '50.00', 'DKK', 'monthly', '2026-03-01', '2026-06-30', '', 'confirmed', 'Cancelled after the trial'],
  ['Design App', 'Pro', '75.00', 'DKK', 'monthly', '2026-09-01', '', '', 'estimate', 'ASSUMPTION: billed by invoice'],
  ['Example CI', 'Free', '0.00', 'USD', 'monthly', '2026-02-01', '', '', 'confirmed', '500 build minutes a month']
];
export const SUBSCRIPTIONS = [SUBSCRIPTIONS_HEADER, ...SUBSCRIPTION_ROWS.map(csvLine)].join('\n') + '\n';

export const TAX_RULES_OBJ = {
  checked: '2026-12-20', status: 'not-registered',
  vat: { registered: false, rate: 0.25, registration_threshold_dkk: 50000, threshold_window: '12 months',
    note: 'Register for VAT before sales pass the limit in 12 months.', sources: ['https://skat.dk/'] },
  estimates: [
    { id: 'sole-trader', label: 'If you register as a sole trader', applies_to: 'profit', rate: 0.37,
      note: 'Leaves out deductions and the personal allowance.', sources: ['https://skat.dk/'] },
    { id: 'aps', label: 'If you start an ApS', applies_to: 'profit', rate: 0.22,
      note: 'Company tax only. ASSUMPTION: no dividends are paid.', sources: [] },
    { id: 'sales-share', label: 'A rough share of sales', applies_to: 'revenue', rate: 0.1,
      note: 'A planning figure on money in, not a real tax.', sources: ['https://virk.dk/'] }
  ],
  notes: ['Register the company before you start selling.', 'Keep receipts and the accounts for 5 years.']
};
export const TAX_RULES = JSON.stringify(TAX_RULES_OBJ, null, 2) + '\n';

// A real PNG of random pixels (incompressible), for receipts: small for the normal upload, big for the scaling (UX note 7).
export function png(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const pixels = randomBytes(width * 3 * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

// Width and height of a JPEG (from its start-of-frame marker), or null when the bytes are not a JPEG.
export function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i < buf.length - 9;) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

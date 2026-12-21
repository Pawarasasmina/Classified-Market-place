const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');

function load(file, mocks = {}, globals = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, Set, JSON, ...globals, require: (name) => {
    if (name === 'react/jsx-runtime') return require('../node_modules/react/jsx-runtime');
    if (!(name in mocks)) throw new Error(name);
    return mocks[name];
  } });
  return exports;
}
const csv = load('lib/report-export.ts');

test('CSV keeps exact financial strings, currency and IDs without display formatting', () => {
  const output = csv.buildTransactionCsv([
    { id: 'tx-1', currency: 'AED', amount: '1000.10', revenue: '1000.10', walletNet: '-1000.10' },
    { id: 'tx-2', currency: 'USD', amount: '0.20', revenue: '0.00', walletNet: '0.00' },
  ]);
  assert.equal(output, 'id,currency,amount,revenue,walletNet\r\ntx-1,AED,1000.10,1000.10,-1000.10\r\ntx-2,USD,0.20,0.00,0.00');
});

test('CSV escapes commas, quotes and line breaks and neutralizes spreadsheet formulas', () => {
  const output = csv.buildTransactionCsv([{ id: '=SUM(1,1)', description: 'Desk, "Oak"\nLarge', amount: '-0.10' }]);
  assert.equal(output, 'id,description,amount\r\n"\'=SUM(1,1)","Desk, ""Oak""\nLarge",-0.10');
});

test('download buttons use the displayed report snapshot, including every transaction', async () => {
  const rows = Array.from({ length: 301 }, (_, index) => ({ id: `tx-${index}`, amount: '0.10', currency: 'AED' }));
  const report = { range: { from: '2026-12-01', to: '2026-12-18' }, totals: [{ currency: 'AED', revenue: '30.10' }], transactions: rows, walletBalances: [{ difference: '0.00' }] };
  const blobs = [], files = [];
  const { AdminReportDownload } = load('components/marketplace/admin-report-download.tsx', { '@/lib/report-export': csv }, {
    Blob,
    URL: { createObjectURL: (blob) => { blobs.push(blob); return `blob:${blobs.length}`; }, revokeObjectURL: () => {} },
    setTimeout: () => 0,
    document: { body: { appendChild() {} }, createElement: () => ({ click() { files.push(this.download); }, remove() {} }) },
  });
  const controls = AdminReportDownload({ report }).props.children;
  controls[0].props.onClick();
  controls[1].props.onClick();
  assert.deepEqual(JSON.parse(await blobs[0].text()), report);
  const exported = await blobs[1].text();
  assert.equal(exported.split('\r\n').length, 302);
  assert.ok(exported.endsWith('tx-300,0.10,AED'));
  assert.deepEqual(files, ['finance-reconciliation.json', 'finance-transactions.csv']);
});

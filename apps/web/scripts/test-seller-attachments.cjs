const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');
const { renderToStaticMarkup } = require('../node_modules/react-dom/server');

function load(file, mocks = {}, globals = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, atob, Uint8Array, Error, Blob, ...globals, require: (name) => {
    if (name === 'react/jsx-runtime') return require('../node_modules/react/jsx-runtime');
    if (!(name in mocks)) throw new Error(name);
    return mocks[name];
  } });
  return exports;
}
const helpers = load('lib/seller-attachments.ts');
const data = (type, content) => `data:${type};base64,${Buffer.from(content).toString('base64')}`;

test('uploaded PDFs and images decode into the same bytes for private browser previews', () => {
  const pdf = helpers.decodeSellerAttachment(data('application/pdf', '%PDF-1.7\nSample test document'));
  assert.equal(pdf.preview, 'pdf');
  assert.equal(Buffer.from(pdf.bytes).toString(), '%PDF-1.7\nSample test document');
  assert.equal(helpers.decodeSellerAttachment(data('image/png', 'fixture')).preview, 'image');
});
test('active content, SVGs, office files and falsely labeled PDFs are download-only', () => {
  for (const [type, content] of [['text/html', '<script>test</script>'], ['image/svg+xml', '<svg/>'], ['application/pdf', '<html>test</html>'], ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'fixture']]) {
    const file = helpers.decodeSellerAttachment(data(type, content));
    assert.equal(file.preview, null);
    assert.equal(file.mimeType, 'application/octet-stream');
  }
});
test('invalid external links and broken or missing content do not create file previews', () => {
  assert.equal(helpers.getSellerAttachment(null), null);
  assert.equal(helpers.getSellerAttachment({ name: '../trade\\license.pdf' }).name, '.._trade_license.pdf');
  assert.equal(helpers.getSellerAttachment({ name: 'license.pdf' }).dataUrl, null);
  for (const value of ['https://external.invalid/document', 'javascript:alert(1)', 'data:application/pdf;base64,%%%']) {
    assert.throws(() => helpers.decodeSellerAttachment(value));
  }
});

function attachment(file) {
  const states = [], blobs = [], downloaded = [];
  let hook = 0;
  const { SellerAttachments } = load('components/marketplace/seller-attachments.tsx', {
    react: { useState: (initial) => { const index = hook++; return [initial, (next) => { states[index] = next; }]; }, useEffect: () => {} },
    '@/lib/seller-attachments': helpers,
  }, {
    URL: { createObjectURL: (blob) => { blobs.push(blob); return 'blob:private-document'; }, revokeObjectURL: () => {} },
    document: { body: { appendChild() {} }, createElement: () => ({ click() { downloaded.push({ href: this.href, download: this.download }); }, remove() {} }) },
  });
  const wrapper = SellerAttachments({ files: [file] });
  const child = wrapper.props.children[0];
  return { card: child.type(child.props), states, blobs, downloaded };
}
function buttons(element) {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap(buttons);
  return [...(element.type === 'button' ? [element] : []), ...buttons(element.props?.children)];
}
test('admin cards show actual filename and buttons that do not submit the moderation form', async () => {
  const card = attachment({ name: 'business-registration.pdf', dataUrl: data('application/pdf', '%PDF-1.7\nTEST DOCUMENT') });
  const html = renderToStaticMarkup(card.card);
  assert.match(html, /business-registration.pdf/);
  assert.match(html, /Preview attachment/);
  const controls = buttons(card.card);
  assert.ok(controls.every((button) => button.props.type === 'button'));
  controls.find((button) => button.props.children === 'Preview attachment').props.onClick();
  assert.equal(card.blobs[0].type, 'application/pdf');
  assert.equal(card.states[0].url, 'blob:private-document');
  controls.find((button) => button.props.children === 'Download attachment').props.onClick();
  assert.equal(card.downloaded[0].download, 'business-registration.pdf');
  assert.equal(await card.blobs[0].text(), '%PDF-1.7\nTEST DOCUMENT');
});
test('legacy metadata without stored content shows re-upload guidance instead of a broken link', () => {
  const card = attachment({ name: 'missing.pdf' });
  const html = renderToStaticMarkup(card.card);
  assert.match(html, /File content is unavailable/);
  assert.equal(buttons(card.card).length, 0);
});

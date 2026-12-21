const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');
const React = require('../node_modules/react');
const { renderToStaticMarkup } = require('../node_modules/react-dom/server');
const read = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
function compile(source, mocks = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, Date, ...globals, require: (name) => {
    if (name === 'react/jsx-runtime') return require('../node_modules/react/jsx-runtime');
    if (!(name in mocks)) throw new Error(name);
    return mocks[name];
  } });
  return exports;
}
const seller = { id: 'profile-1', status: 'APPROVED', user: { displayName: 'Demo seller', email: 'seller@example.com' }, approvedAt: '2026-12-18T00:00:00Z', privilegeTier: { name: 'Free' }, documentRequests: [{ id: 'request-1', label: 'Updated registration', slug: 'updated-registration', description: 'Upload your current registration' }], documentSubmissions: [], formDefinition: { fields: [] } };

test('saved seller decisions retain an expandable document request and review form', () => {
  const file = ts.createSourceFile('page.tsx', read('app/(main)/admin/sellers/approvals/page.tsx'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ['formatAnswerValue', 'formatDateTime', 'getSellerTimelineLabel', 'SellerStatusBadge', 'SellerAnswers', 'SellerDocumentReviews', 'SellerDocumentRequestForm', 'SellerHistoryCard'];
  const source = file.statements.filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map((node) => node.getText(file)).join('\n') + '\nexports.Card = SellerHistoryCard;';
  const { Card } = compile(source, {}, {
    createSellerDocumentRequestAction: async () => {},
    AdminSubmitButton: ({ children }) => React.createElement('button', null, children),
    SellerAttachments: () => null,
  });
  for (const status of ['APPROVED', 'REJECTED']) {
    const html = renderToStaticMarkup(React.createElement(Card, { seller: { ...seller, status }, tone: status === 'APPROVED' ? 'approved' : 'rejected' }));
    assert.match(html, /Request documents and review uploads/);
    assert.match(html, /Send document request/);
    assert.match(html, /name="sellerProfileId" value="profile-1"/);
    assert.match(html, /does not change seller approval status/);
  }
});

test('approved sellers have a usable document-upload section without another approval submission', () => {
  const { SellerRequestedDocuments } = compile(read('components/marketplace/seller-onboarding-panel.tsx'), {
    '@/app/(main)/actions': new Proxy({}, { get: () => async () => {} }),
    '@/components/marketplace/seller-form-fields': { SellerFormFields: () => null },
    '@/components/marketplace/seller-action-form': { SellerActionForm: ({ children }) => React.createElement('form', null, children) },
  });
  const html = renderToStaticMarkup(React.createElement(SellerRequestedDocuments, { profile: seller, returnTo: '/my-listings' }));
  assert.match(html, /Updated registration/);
  assert.match(html, /Upload your current registration/);
  assert.match(html, /name="requestId" value="request-1"/);
  assert.match(html, /name="sellerFile:updated-registration"/);
  assert.match(html, /Submit document/);
  assert.doesNotMatch(html, /Submit for admin review/);
});

test('approved dashboard and profile both render the requested-document component', () => {
  for (const file of ['app/(main)/my-listings/page.tsx', 'app/(main)/profile/page.tsx']) {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let count = 0;
    function visit(node) { if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(source) === 'SellerRequestedDocuments') count++; ts.forEachChild(node, visit); }
    visit(source);
    assert.ok(count > 0, file);
  }
});

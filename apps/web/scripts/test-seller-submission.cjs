const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');

const read = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
function compile(source, globals = {}, mocks = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Date, ...globals, require: (name) => {
      if (name === 'react/jsx-runtime') return require('../node_modules/react/jsx-runtime');
      if (!(name in mocks)) throw new Error(`Unexpected import ${name}`);
      return mocks[name];
    },
  });
  return exports;
}
class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
const names = ['switchToSellerAction', 'saveSellerProfileAction', 'submitSellerProfileAction', 'submitSellerDocumentAction', 'requestVerifiedSellerAction'];
function actions({ failure = null, authFailure = null } = {}) {
  const file = ts.createSourceFile('actions.ts', read('app/(main)/actions.ts'), ts.ScriptTarget.Latest, true);
  const code = file.statements.filter((node) => ts.isFunctionDeclaration(node) && [...names, 'sellerActionFailure'].includes(node.name?.text)).map((node) => node.getText(file)).join('\n');
  const requests = [], invalidations = [], parses = [];
  const request = async (...args) => { requests.push(args); if (failure) throw failure; };
  const mod = compile(code, {
    MarketplaceApiError: ApiError,
    getSafeNextPath: (value, fallback) => value || fallback,
    cleanOptional: (value) => value || undefined,
    requireSessionContext: async () => { if (authFailure) throw authFailure; return { accessToken: 'token' }; },
    parseSellerFormAnswers: async (data) => { parses.push(data); return { answers: { businessName: 'Unsaved business' }, files: [] }; },
    updateMySellerProfile: request, submitMySellerProfile: request, submitSellerDocument: request, switchToSeller: request, requestVerifiedSeller: request,
    getActionMessage: (error, fallback) => error?.message || fallback,
    revalidateSellerPaths: () => invalidations.push(true),
    withQueryParam: (url, query) => `${url}?${new URLSearchParams(query)}`,
    redirect: (url) => { const error = new Error(url); error.redirect = true; throw error; },
  });
  return { mod, requests, invalidations, parses };
}
const data = () => new FormData();

for (const name of names) {
  test(`${name} returns a retryable inline error on API unavailability without claiming success`, async () => {
    const { mod, requests, invalidations } = actions({ failure: new ApiError('API unavailable at internal address', 503) });
    const result = await mod[name](data());
    assert.match(result.message, /temporarily unavailable/);
    assert.doesNotMatch(result.message, /internal address/);
    assert.equal(requests.length, 1);
    assert.equal(invalidations.length, 0);
  });
}
test('successful submission forwards the answers and retains the normal success redirect', async () => {
  const { mod, requests, invalidations } = actions();
  await assert.rejects(mod.submitSellerProfileAction(data()), (error) => error.redirect && error.message === '/sell?seller=submitted');
  assert.equal(requests.length, 1);
  assert.equal(requests[0][1].formAnswers.businessName, 'Unsaved business');
  assert.equal(invalidations.length, 1);
});
test('server validation errors are visible to the seller and authentication redirects are preserved', async () => {
  const { mod } = actions({ failure: new ApiError('Complete required business name', 400) });
  assert.equal((await mod.submitSellerProfileAction(data())).message, 'Complete required business name');
  const loginRedirect = new Error('Authentication redirect');
  const guarded = actions({ authFailure: loginRedirect });
  await assert.rejects(guarded.mod.submitSellerProfileAction(data()), (error) => error === loginRedirect);
  assert.equal(guarded.requests.length, 0);
});

function clientForm(action) {
  const states = [], transitions = [];
  const formData = { marker: 'typed fields and selected files' };
  const { SellerActionForm } = compile(read('components/marketplace/seller-action-form.tsx'), { FormData: class { constructor() { return formData; } } }, {
    react: { useState: () => [{ message: null }, (value) => states.push(value)], useTransition: () => [false, (run) => transitions.push(run())] },
    'next/navigation': { unstable_rethrow: (error) => { if (error.redirect) throw error; } },
  });
  const rendered = SellerActionForm({ action, children: 'fields' });
  return { rendered, states, transitions, formData };
}
test('client form submits explicitly, keeps entered fields/files, and displays the returned error', async () => {
  let received;
  const form = clientForm(async (value) => { received = value; return { message: 'Try again shortly' }; });
  assert.equal(form.rendered.props.action, undefined);
  let prevented = false;
  form.rendered.props.onSubmit({ preventDefault: () => { prevented = true; }, currentTarget: { reset: () => assert.fail('Failed submissions must not reset the form') } });
  await Promise.all(form.transitions);
  assert.equal(prevented, true);
  assert.equal(received, form.formData);
  assert.equal(form.states.at(-1).message, 'Try again shortly');
});
test('client invocation failures are recoverable but framework redirects are rethrown', async () => {
  const form = clientForm(async () => { throw new Error('Connection lost'); });
  form.rendered.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  await Promise.all(form.transitions);
  assert.match(form.states.at(-1).message, /could not be confirmed/);
  const redirect = Object.assign(new Error('Navigate'), { redirect: true });
  const navigated = clientForm(async () => { throw redirect; });
  navigated.rendered.props.onSubmit({ preventDefault() {}, currentTarget: {} });
  await assert.rejects(Promise.all(navigated.transitions), (error) => error === redirect);
});

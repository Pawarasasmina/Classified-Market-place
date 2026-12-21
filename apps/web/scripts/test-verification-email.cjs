const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('../node_modules/typescript');
const React = require('../node_modules/react');
const { renderToStaticMarkup } = require('../node_modules/react-dom/server');

async function render(delivery) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/app/(main)/verify-email/page.tsx'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  const mocks = {
    'react/jsx-runtime': require('../node_modules/react/jsx-runtime'),
    'next/link': { default: ({ href, children }) => React.createElement('a', { href }, children) },
    '@/components/marketplace/email-verification-auto-login': { EmailVerificationAutoLogin: () => null },
    '@/components/marketplace/profile-form': { EmailVerificationPanel: () => null, PublicEmailVerificationPanel: () => null },
    '@/lib/auth-dal': { getSessionUser: async () => null },
    '@/lib/redirects': { getSafeNextPath: () => '/my-listings' },
  };
  vm.runInNewContext(code, { exports, require: (name) => { if (!(name in mocks)) throw new Error(name); return mocks[name]; } });
  return renderToStaticMarkup(await exports.default({ searchParams: Promise.resolve({ registered: 'true', email: 'test@example.com', delivery }) }));
}

test('Mailtrap sandbox directs users to the test inbox rather than promising personal inbox delivery', async () => {
  const html = await render('sandbox');
  assert.match(html, /Mailtrap test inbox/);
  assert.match(html, /will not arrive in your personal inbox/);
});
test('failed delivery preserves account creation and explains resend', async () => {
  const html = await render('failed');
  assert.match(html, /Account created/);
  assert.match(html, /could not be delivered/);
  assert.doesNotMatch(html, /We sent a verification email/);
});
test('SMTP acceptance does not claim final inbox delivery', async () => {
  assert.match(await render('accepted'), /accepted by the mail service/);
});
test('older registration URLs do not unconditionally claim an email was sent', async () => {
  const html = await render(undefined);
  assert.doesNotMatch(html, /We sent a verification email/);
  assert.match(html, /configured email inbox/);
});

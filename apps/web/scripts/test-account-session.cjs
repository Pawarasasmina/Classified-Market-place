const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../../api/node_modules/typescript');

// Exercise actual web source with isolated framework/API adapters. No network.
function load(file, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, URL, Response, Headers, process, require: (name) => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency ${name}`);
    return mocks[name];
  } });
  return exports;
}
class ApiError extends Error { constructor(status) { super('API unavailable'); this.status = status; } }
class WebResponse extends Response {
  static redirect(url, status) { return new WebResponse(null, { status, headers: { Location: String(url) } }); }
  static next(options) { return options; }
}
const redirects = load('lib/redirects.ts', { '@/lib/admin-permissions': { hasAnyAdminPermission: () => false } });
const adminPermissions = load('lib/admin-permissions.ts');
const adminNavigation = load('lib/admin-navigation.ts', { '@/lib/admin-permissions': adminPermissions });

function refreshRoute(refresh) {
  let saved;
  let cleared = false;
  const mod = load('app/api/auth/refresh/route.ts', {
    'next/server': { NextResponse: WebResponse },
    '@/lib/marketplace-api': { MarketplaceApiError: ApiError, refreshSession: refresh },
    '@/lib/redirects': redirects,
    '@/lib/admin-navigation': adminNavigation,
    '@/lib/session': {
      getRefreshToken: async () => 'cookie-refresh',
      setSessionTokens: async (tokens) => { saved = tokens; },
      clearAccessToken: async () => { cleared = true; },
    },
  });
  return { get: mod.GET, saved: () => saved, cleared: () => cleared };
}
const request = (next = '/messages') => {
  const url = `https://market.example/api/auth/refresh?next=${encodeURIComponent(next)}`;
  return { url, nextUrl: new URL(url) };
};

test('refresh handler persists both rotated credentials before returning to the original page', async () => {
  const tokens = { accessToken: 'new-access', refreshToken: 'new-refresh' };
  const route = refreshRoute(async (token) => { assert.equal(token, 'cookie-refresh'); return tokens; });
  const response = await route.get(request('/messages?conversation=123'));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), 'https://market.example/messages?conversation=123');
  assert.equal(route.saved(), tokens);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('revoked refresh credentials are cleared and redirected to login', async () => {
  const route = refreshRoute(async () => { throw new ApiError(401); });
  const response = await route.get(request());
  assert.equal(route.cleared(), true);
  assert.equal(new URL(response.headers.get('location')).pathname, '/login');
  assert.equal(route.saved(), undefined);
});

test('transient backend outage preserves refresh cookies rather than logging the user out', async () => {
  const route = refreshRoute(async () => { throw new ApiError(503); });
  const response = await route.get(request());
  assert.equal(response.status, 503);
  assert.equal(route.cleared(), false);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /Retry connection/);
});

test('outage recovery can render without consuming a refresh token', async () => {
  const route = refreshRoute(async () => { throw new Error('Must not rotate'); });
  const req = request('/admin/sellers/approvals?documentRequest=created');
  req.nextUrl.searchParams.set('unavailable', '1');
  const response = await route.get(req);
  assert.equal(response.status, 503);
  assert.equal(route.cleared(), false);
  assert.match(await response.text(), /next=%2Fadmin%2Fsellers%2Fapprovals%3FdocumentRequest%3Dcreated/);
});

test('sign-out clears local cookies even when remote revocation fails', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/app/(main)/actions.ts'), 'utf8');
  const file = ts.createSourceFile('actions.ts', source, ts.ScriptTarget.Latest, true);
  const action = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'logoutAction');
  let cleared = false;
  let attempted = false;
  const exports = {};
  vm.runInNewContext(ts.transpileModule(action.getText(file), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, console: { error() {} },
    getRefreshToken: async () => 'refresh',
    logoutSession: async () => { attempted = true; throw new Error('offline'); },
    clearAccessToken: async () => { cleared = true; },
    revalidatePath() {}, redirect: (url) => { throw new Error(`REDIRECT ${url}`); },
  });
  await assert.rejects(exports.logoutAction(), /REDIRECT \/$/);
  assert.equal(attempted, true);
  assert.equal(cleared, true);
});

test('external, backslash and recursive refresh return URLs cannot escape the site', async () => {
  for (const target of ['https://attacker.example', '//attacker.example', '/\\attacker.example', '/api/auth/refresh']) {
    const route = refreshRoute(async () => ({ accessToken: 'access', refreshToken: 'refresh' }));
    const response = await route.get(request(target));
    assert.equal(response.headers.get('location'), 'https://market.example/');
  }
});

test('page rendering redirects to the cookie-writing handler instead of consuming a refresh token', async () => {
  const mod = load('lib/auth-dal.ts', {
    'server-only': {}, 'react': { cache: (fn) => fn },
    'next/cache': { unstable_noStore: () => {} },
    'next/headers': { headers: async () => new Headers({ 'x-marketplace-path': '/my-listings' }) },
    'next/navigation': { redirect: (url) => { throw new Error(`REDIRECT ${url}`); } },
    '@/lib/marketplace-api': { MarketplaceApiError: ApiError, fetchCurrentUser: async () => { throw new ApiError(401); } },
    '@/lib/session': { getAccessToken: async () => 'old-access', getRefreshToken: async () => 'cookie-refresh' },
    '@/lib/redirects': redirects,
    '@/lib/admin-navigation': adminNavigation,
  });
  await assert.rejects(mod.getSessionContext(), /REDIRECT \/api\/auth\/refresh\?next=%2Fmy-listings/);
});

test('proxy overwrites untrusted return-path headers with the requested internal URL', () => {
  const mod = load('proxy.ts', { 'next/server': { NextResponse: WebResponse } });
  const result = mod.proxy({ headers: new Headers({ 'x-marketplace-path': '//attacker.example' }), nextUrl: new URL('https://market.example/profile?tab=sessions') });
  assert.equal(result.request.headers.get('x-marketplace-path'), '/profile?tab=sessions');
});

test('current-user outage goes to recovery instead of treating a signed-in visitor as anonymous', async () => {
  const mod = load('lib/auth-dal.ts', {
    'server-only': {}, 'react': { cache: (fn) => fn },
    'next/cache': { unstable_noStore: () => {} },
    'next/headers': { headers: async () => new Headers({ 'x-marketplace-path': '/admin/sellers/approvals' }) },
    'next/navigation': { redirect: (url) => { throw new Error(`REDIRECT ${url}`); } },
    '@/lib/marketplace-api': { MarketplaceApiError: ApiError, fetchCurrentUser: async () => { throw new ApiError(503); } },
    '@/lib/session': { getAccessToken: async () => 'access', getRefreshToken: async () => 'refresh' },
    '@/lib/redirects': redirects,
    '@/lib/admin-navigation': adminNavigation,
  });
  await assert.rejects(mod.getSessionContext(), /REDIRECT \/api\/auth\/refresh\?next=%2Fadmin%2Fsellers%2Fapprovals&unavailable=1/);
});

test('admin navigation and direct URL access agree for every configured role', () => {
  const roles = [...adminPermissions.assignableUserRoles, 'UNKNOWN'];
  const allItems = adminNavigation.getAdminNavigationSections('ADMIN').flatMap((section) => section.items).filter((item) => item.href.startsWith('/admin'));
  for (const role of roles) {
    for (const item of allItems) {
      const expected = adminPermissions.hasAdminPermission(role, item.permission);
      assert.equal(adminNavigation.canAccessAdminPath(role, item.href), expected, `${role} ${item.href}`);
      assert.equal(adminNavigation.canAccessAdminPath(role, `${item.href}?page=2`), expected);
    }
  }
  assert.equal(adminNavigation.canAccessAdminPath('FINANCE_MANAGER', '/admin/sellers/form'), false);
  assert.equal(adminNavigation.canAccessAdminPath('SUPPORT', '/admin/reports/reconciliation'), false);
  assert.equal(adminNavigation.canAccessAdminPath('ANALYST', '/admin/reports/reconciliation'), true);
  assert.equal(adminNavigation.canAccessAdminPath('MODERATOR', '/admin/users/some-user/listings'), false);
});

test('session requirement rejects restricted direct admin URLs before page data is loaded', async () => {
  const mod = load('lib/auth-dal.ts', {
    'server-only': {}, 'react': { cache: (fn) => fn },
    'next/cache': { unstable_noStore: () => {} },
    'next/headers': { headers: async () => new Headers() },
    'next/navigation': { redirect: (url) => { throw new Error(`REDIRECT ${url}`); } },
    '@/lib/marketplace-api': { MarketplaceApiError: ApiError, fetchCurrentUser: async () => ({ role: 'FINANCE_MANAGER' }) },
    '@/lib/session': { getAccessToken: async () => 'access', getRefreshToken: async () => null },
    '@/lib/redirects': redirects,
    '@/lib/admin-navigation': adminNavigation,
  });
  await assert.rejects(mod.requireSessionContext('/admin/sellers/form'), /REDIRECT \/$/);
  await assert.rejects(mod.requireSessionContext('/admin/audit-logs'), /REDIRECT \/$/);
  assert.equal((await mod.requireSessionContext('/admin/reports/reconciliation')).user.role, 'FINANCE_MANAGER');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');
const React = require('../node_modules/react');
const { renderToStaticMarkup } = require('../node_modules/react-dom/server');

function compile(source, mocks = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports, process, Date, Map, Promise, ...globals, require: (name) => {
    if (name === 'react/jsx-runtime') return require('../node_modules/react/jsx-runtime');
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`);
    return mocks[name];
  } });
  return exports;
}
const source = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
const load = (file, mocks = {}) => compile(source(file), mocks);
const Link = ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children);
const summary = { averageRating: null, ratingCount: 0, reviewCount: 0, reputationScore: 0 };
const user = { id: 'seller-1', sellerPriorityTier: 'NONE', sellerBadges: [], emailVerified: true, phoneVerified: true };
const quota = { freeListingAllowance: 3, freeListingRemaining: 2, freeListingUsed: 1, listingFeeAmount: '10', listingFeeCurrency: 'AED', canSubmit: true, activeListingCount: 0, pendingListingCount: 1 };
const listing = (values = {}) => ({ id: 'ad-1', title: 'Example ad', categoryId: 'cat-1', categorySlug: 'cars', subcategory: 'Cars', status: 'Pending', listingPaymentMode: 'PAID', approvedAt: null, submittedAt: null, imagePalette: [], imageUrls: [], description: 'Sample description', sellerBadges: [], priceLabel: 'AED 20', location: 'Test', postedLabel: 'Today', viewCountValue: 0, saveCount: 0, chatCount: 0, conversionRate: 0, boostedViewCount: 0, boostedInquiryCount: 0, boostConversionRate: 0, isBoosted: false, ...values });
async function pageHtml({ ads = [listing()], paid = false, status = 'APPROVED', reviews = [], params = {}, badges = [], categoryQuota = quota } = {}) {
  const calls = [];
  const api = {
    fetchMySellerProfile: async () => ({ sellerProfile: { status, badges, verifiedSellerStatus: 'NONE', privilegeTier: { name: 'Free Seller' }, formAnswers: {}, user }, formDefinition: { fields: [] } }),
    fetchMyListings: async () => ads,
    fetchBoostPackages: async () => [],
    fetchMyWallet: async () => ({ balance: '100', currency: 'AED', ledger: [] }),
    fetchMyListingQuota: async (_token, category) => { calls.push(category); return category ? categoryQuota : quota; },
    fetchSellerRatingSummary: async () => summary,
    fetchMyTransactions: async () => [],
    fetchReceivedSellerRatings: async () => { if (reviews === null) throw new Error('Unavailable'); return reviews; },
  };
  const component = load('app/(main)/my-listings/page.tsx', {
    'next/link': { default: Link },
    '@/lib/seller-pilot': { arePaidSellerActionsEnabled: () => paid },
    '@/lib/auth-dal': { requireSessionContext: async () => ({ accessToken: 'token', user }) },
    '@/lib/marketplace-api': api,
    '@/lib/marketplace': { humanizeBoostPlacement: (value) => value },
    '@/app/(main)/actions': new Proxy({}, { get: () => () => {} }),
    '@/components/marketplace/seller-onboarding-panel': { SellerOnboardingPanel: () => React.createElement('p', null, 'Seller approval workflow'), SellerRequestedDocuments: () => null },
    '@/components/marketplace/seller-rating-summary': { SellerRatingSummary: () => React.createElement('p', null, 'Rating summary') },
    '@/components/marketplace/seller-dashboard-events': { SellerDashboardEvents: () => React.createElement('p', null, 'Seller updates') },
    '@/components/marketplace/seller-readonly-snapshot': { SellerReadonlySnapshot: () => React.createElement('p', null, 'Your seller history') },
  }).default;
  return { html: renderToStaticMarkup(await component({ searchParams: Promise.resolve(params) })), calls };
}

test('free pilot retains balances, requests and feedback while hiding purchase controls', async () => {
  const { html } = await pageHtml({ ads: [listing({ approvedAt: '2026-12-01' })] });
  assert.match(html, /Wallet balance/);
  assert.match(html, /Payment overview/);
  assert.match(html, /Customer feedback/);
  assert.match(html, /blocked by an unpaid request/);
  assert.match(html, /contact support/);
  assert.doesNotMatch(html, /Continue checkout|Top up wallet|Available boost packages/);
});

test('paid mode offers authoritative checkout even without a transaction in the recent preview', async () => {
  const { html } = await pageHtml({ paid: true, ads: [listing({ approvedAt: '2026-12-01' })] });
  assert.match(html, /href="\/listings\/ad-1\/checkout"/);
  assert.match(html, /Continue checkout/);
  assert.match(html, /Top up wallet/);
});

test('draft, under-review and rejected ads never ask for payment', async () => {
  const { html } = await pageHtml({ paid: true, ads: [listing(), listing({ id: 'draft', status: 'Draft' }), listing({ id: 'rejected', status: 'Rejected', rejectionReason: 'Photo missing' })] });
  assert.doesNotMatch(html, /Continue checkout/);
  assert.match(html, /No fee due/);
  assert.match(html, /No payment is due/);
  assert.match(html, /Photo missing/);
  assert.match(html, /resubmit for review/);
});

test('assigned badges respect expiry/visibility and contact verification does not claim KYC', async () => {
  const badge = (id, extra = {}) => ({ id, badgeType: { label: id, isActive: true, isHidden: false, ...extra } });
  const { html } = await pageHtml({ badges: [badge('Approved business badge'), badge('Hidden badge', { isHidden: true }), { ...badge('Expired badge'), expiresAt: '2000-01-01' }] });
  assert.match(html, /Approved business badge/);
  assert.match(html, /Contact details verified/);
  assert.doesNotMatch(html, /Identity verified|Hidden badge|Expired badge/);
  assert.match(html, /Seller plan: Free Seller/);
});

test('category quota uses the selected category and explains the actual cap', async () => {
  const { html, calls } = await pageHtml({ params: { category: 'cars' }, categoryQuota: { ...quota, canSubmit: false, activeListingLimit: 0, activeListingCount: 0 } });
  assert.deepEqual(calls, [undefined, 'cars']);
  assert.match(html, /Active ad limit reached/);
  assert.match(html, /Effective rules for the selected category/);
});

test('feedback failures are visible and suspended sellers retain read-only history', async () => {
  assert.match((await pageHtml({ reviews: null })).html, /Feedback is temporarily unavailable/);
  const { html } = await pageHtml({ status: 'SUSPENDED' });
  assert.match(html, /Seller approval workflow/);
  assert.match(html, /Your seller history/);
  assert.match(html, /Seller updates/);
});

test('seller events are queried by type, ordered, linked and survive partial delivery failures', async () => {
  const calls = [];
  const { SellerDashboardEvents } = load('components/marketplace/seller-dashboard-events.tsx', {
    'next/link': { default: Link },
    '@/lib/notifications-api': { fetchNotifications: async (_token, query) => {
      calls.push(query);
      if (query.type === 'BOOST') throw new Error('Unavailable');
      if (query.type === 'LISTING') return [{ id: 'decision', type: 'LISTING', title: 'Ad rejected', body: 'Correct photos', listingId: 'ad-1', createdAt: '2026-12-10T00:00:00Z', readAt: null }];
      if (query.type === 'TRANSACTION') return [{ id: 'payment', type: 'TRANSACTION', title: 'Payment failed', createdAt: '2026-12-11T00:00:00Z', readAt: null }];
      return [];
    } },
  });
  const html = renderToStaticMarkup(await SellerDashboardEvents({ accessToken: 'token' }));
  assert.equal(calls.length, 5);
  assert.ok(calls.every((query) => query.type && query.take === 6));
  assert.match(html, /Some seller updates are temporarily unavailable/);
  assert.match(html, /href="\/my-listings#listing-ad-1"/);
  assert.match(html, /href="\/transactions"/);
  assert.ok(html.indexOf('Payment failed') < html.indexOf('Ad rejected'));
});

test('pilot policy defaults to free and only explicitly enables paid actions', () => {
  const oldValue = process.env.MARKETPLACE_PAID_ACTIONS_ENABLED;
  const policy = load('lib/seller-pilot.ts', { 'server-only': {} });
  try {
    delete process.env.MARKETPLACE_PAID_ACTIONS_ENABLED;
    assert.equal(policy.arePaidSellerActionsEnabled(), false);
    process.env.MARKETPLACE_PAID_ACTIONS_ENABLED = 'false';
    assert.equal(policy.arePaidSellerActionsEnabled(), false);
    process.env.MARKETPLACE_PAID_ACTIONS_ENABLED = 'true';
    assert.equal(policy.arePaidSellerActionsEnabled(), true);
  } finally {
    if (oldValue === undefined) delete process.env.MARKETPLACE_PAID_ACTIONS_ENABLED;
    else process.env.MARKETPLACE_PAID_ACTIONS_ENABLED = oldValue;
  }
});

test('direct financial server actions stop before calling payment APIs during the pilot', async () => {
  const file = ts.createSourceFile('actions.ts', source('app/(main)/actions.ts'), ts.ScriptTarget.Latest, true);
  for (const name of ['boostListingAction', 'completeListingPaymentAction', 'walletTopUpAction', 'upgradeSellerPrivilegeAction']) {
    const node = file.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
    assert.ok(node, name);
    const actions = compile(node.getText(file), {}, { arePaidSellerActionsEnabled: () => false, redirect: (url) => { throw new Error(`REDIRECT ${url}`); } });
    await assert.rejects(actions[name](new FormData()), /REDIRECT \/my-listings\?message=Paid/);
  }
});

test('restricted seller snapshot renders balances, payments and boosts without purchase forms', async () => {
  const { SellerReadonlySnapshot } = load('components/marketplace/seller-readonly-snapshot.tsx', {
    'next/link': { default: Link },
    '@/lib/marketplace-api': {
      fetchMyListings: async () => [listing({ status: 'Rejected', rejectionReason: 'Correct the description', isBoosted: true, boostLabel: 'Top listing' })],
      fetchMyWallet: async () => ({ balance: '75', currency: 'AED' }),
      fetchMyTransactions: async () => [{ id: 'payment', typeLabel: 'Listing fee', amountLabel: 'AED 25', statusLabel: 'Pending' }],
      fetchMyListingQuota: async () => quota,
      fetchSellerRatingSummary: async () => summary,
      fetchReceivedSellerRatings: async () => [{ id: 'review-1', stars: 5, review: 'Quick response', reviewStatus: 'APPROVED' }],
    },
  });
  const html = renderToStaticMarkup(await SellerReadonlySnapshot({ accessToken: 'token', sellerId: 'seller-1' }));
  assert.match(html, /AED 75/);
  assert.match(html, /Listing fee: AED 25/);
  assert.match(html, /Correct the description/);
  assert.match(html, /Existing boost: Top listing/);
  assert.match(html, /Quick response/);
  assert.doesNotMatch(html, /<form|Pay listing fee|Top up wallet/);
});

test('wallet reached directly during the pilot retains history without top-up controls', async () => {
  const page = load('app/(main)/wallet/page.tsx', {
    'next/link': { default: Link },
    '@/lib/seller-pilot': { arePaidSellerActionsEnabled: () => false },
    '@/app/(main)/actions': { walletTopUpAction: () => {} },
    '@/components/marketplace/seller-workspace-panels': { ListingPaymentStatusPanel: () => React.createElement('p', null, 'Payment status') },
    '@/lib/auth-dal': { requireSessionContext: async () => ({ accessToken: 'token' }) },
    '@/lib/marketplace-api': {
      fetchBoostPackages: async () => { throw new Error('Pilot must not fetch purchase packages'); },
      fetchMyListings: async () => [],
      fetchMyTransactions: async () => [],
      fetchMyWallet: async () => ({ balance: '75', currency: 'AED', ledger: [] }),
    },
  }).default;
  const html = renderToStaticMarkup(await page());
  assert.match(html, /AED 75/);
  assert.match(html, /Payment status/);
  assert.doesNotMatch(html, /Top up wallet/);
});

test('direct listing checkout hides payment during pilot and preserves it in paid mode', async () => {
  for (const paid of [false, true]) {
    const page = load('app/(main)/listings/[listingId]/checkout/page.tsx', {
      'next/link': { default: Link },
      '@/lib/seller-pilot': { arePaidSellerActionsEnabled: () => paid },
      '@/app/(main)/actions': { completeListingPaymentAction: () => {} },
      '@/lib/auth-dal': { requireSessionContext: async () => ({ accessToken: 'token' }) },
      '@/lib/marketplace-api': {
        fetchMyListing: async () => listing(),
        fetchListingFeeDecision: async () => ({ status: 'PAYMENT_REQUIRED', requiresCheckout: true, transactionId: 'payment' }),
        fetchMyTransactions: async () => [{ id: 'payment', status: 'PENDING', amountLabel: 'AED 25', statusLabel: 'Pending' }],
      },
    }).default;
    const html = renderToStaticMarkup(await page({ params: Promise.resolve({ listingId: 'ad-1' }), searchParams: Promise.resolve({ status: 'SUCCEEDED' }) }));
    if (paid) assert.match(html, /Pay listing fee/);
    else { assert.doesNotMatch(html, /Pay listing fee/); assert.match(html, /Payments are unavailable during the free pilot/); }
    assert.doesNotMatch(html, /Listing fee paid/);
  }
});

test('seller tier purchase controls follow the same pilot policy', () => {
  for (const paid of [false, true]) {
    const { SellerTierUpgradesPanel } = load('components/marketplace/seller-workspace-panels.tsx', {
      'next/link': { default: Link },
      '@/lib/seller-pilot': { arePaidSellerActionsEnabled: () => paid },
      '@/app/(main)/actions': { upgradeSellerPrivilegeAction: () => {} },
      '@/components/marketplace/seller-rating-summary': { SellerRatingSummary: () => null },
    });
    const html = renderToStaticMarkup(React.createElement(SellerTierUpgradesPanel, { currentTierName: 'Free', returnTo: '/profile', upgradeOptions: [{ id: 'premium', code: 'PREMIUM', name: 'Premium', currency: 'AED', sellerLevelUpgradeFee: '25', monthlyFreeListingLimit: 10 }] }));
    if (paid) assert.match(html, /Upgrade to Premium/);
    else assert.equal(html, '');
  }
});

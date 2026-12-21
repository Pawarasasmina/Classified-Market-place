const fs = require('node:fs');
const path = require('node:path');
const PDFDocument = require('../apps/api/node_modules/pdfkit');
const base = path.join(__dirname, 'Marketplace_Short_Development_Plan_2026-12-16');
const doc = new PDFDocument({size:'A4',margins:{top:45,left:44,right:44,bottom:42},bufferPages:true,info:{Title:'Marketplace: short two-developer development plan',Author:'Project engineering review'}});
const out=fs.createWriteStream(base+'.pdf');doc.pipe(out);
doc.registerFont('Body','C:/Windows/Fonts/segoeui.ttf');doc.registerFont('Bold','C:/Windows/Fonts/segoeuib.ttf');
const w=doc.page.width-88;
function p(s,size=9.1,bold=false,color='#253746'){doc.font(bold?'Bold':'Body').fontSize(size).fillColor(color).text(s,{width:w,lineGap:1.6});doc.moveDown(.34);}
function h(s){doc.moveDown(.25);p(s,11.7,true,'#087f80');}
function bullet(s){p('• '+s);}
p('MARKETPLACE DEVELOPMENT PLAN',19,true,'#087f80');
p('Two developers • Web first • Reviewed 16 December 2026 • Baseline f3b2e9a',8.2,false,'#5b6b78');
h('1. Finish the existing web app');
[
'Fix automated checks: 14 API tests and two listing HTTP tests fail; API test type errors also remain.',
'Fix monthly free-listing limits, category filters, price/newest sorting, boost priority and VIP ranking.',
'Make photos permanent: uploads must survive restarts and deployment. Restore missing originals or re-upload them; the fallback cannot recover photos.',
'Complete registration, email/SMS verification, password reset, Google login, session expiry and logout.',
'Test seller approval → draft/photos → submission → moderation → edit/pause/sold/remove/renew/expire.',
'Test chat using two accounts: messages, offers, unread counts, reconnect, attachments, block and report.',
'Finish seller/admin screens, status labels, quotas, permissions, moderation reasons and accurate reports.',
'Show honest errors/empty states; hide placeholder saved searches, sample inventory and unfinished paid features.',
'Disable development bypasses; protect private files and API access; restrict allowed website origins.',
'Set up automatic checks/deployment, backups, restore, rollback, monitoring, support and privacy/terms pages.'
].forEach(bullet);
h('2. Split the work clearly');
p('Developer 1 — backend and infrastructure',9.8,true);
p('API/test repairs, quota/ranking rules, permanent photo storage, security, listing states, chat/notification reliability, deployment, backups and monitoring.');
p('Developer 2 — frontend and user experience',9.8,true);
p('Search/filter screens, mobile browser layouts, uploads/gallery/draft recovery, login/seller/admin journeys, clear errors/statuses, browser tests and usability.');
p('Both: review important changes and test buyer, seller and admin journeys together on an isolated test database. Demonstrate progress every two-week sprint.');
h('3. Release a free web pilot');
p('Planning window: 12–16 weeks. Re-estimate after the first two sprints; this is not a fixed delivery promise.');
bullet('Weeks 1–4: repair tests, quotas, ranking and search; agree rules and release scope.');
bullet('Weeks 5–8: finish durable photos, security, seller approval and listing journeys.');
bullet('Weeks 9–12: finish chat/admin work, deployment, backups and browser tests.');
bullet('Weeks 13–16: resolve defects, complete owner acceptance testing and release when ready.');
p('Release gate: seller posts a free ad → admin approves → buyer finds, views photos, saves and sends an offer. Photos and chat survive redeployment. Keep real charging disabled until payment work passes.',9.1,true);
doc.addPage();
p('WHAT TO BUILD NEXT',17,true,'#087f80');
p('Do these as separate tracks after the web pilot is stable.',9.2,false,'#5b6b78');
h('4. Discovery and notifications');
bullet('Connect and verify Elasticsearch/autocomplete; add reliable update retries so changed or removed ads stay correct.');
bullet('Finish maps, distance sorting and advanced filters.');
bullet('Build persisted saved searches, matching email/push alerts, preferences and unsubscribe.');
bullet('Add push delivery, chat across multiple servers, fast thumbnails/CDN and measured caching.');
bullet('Add scam, duplicate and prohibited-content checks, with human review and appeals.');
p('D1: search/data/jobs/delivery. D2: search/maps/preferences screens and integration tests.',8.7,true);
h('5. Mobile marketplace — mostly new work');
p('The mobile app is a starter screen. Choose one framework: existing Expo/React Native or the original Flutter requirement.');
bullet('Build login/verification, home, search/maps, details and saved items.');
bullet('Build camera/uploads, drafts, posting, seller inventory and profiles.');
bullet('Build chat/offers, push, notification settings and offline recovery.');
bullet('Add secure sessions, Android/iOS device tests and signed release builds.');
p('D2 leads mobile; D1 supplies stable APIs, uploads, chat and push. Do not double-book D2 with full mobile and new web work.',8.7,true);
h('6. Payments — finish before collecting money');
bullet('Use: submit → admin approval → payment if required → activate.');
bullet('Connect a real payment provider; secure callbacks and prevent duplicate charges or wallet credits.');
bullet('Finish top-ups, refunds, receipts, checkout recovery and financial reconciliation.');
bullet('Add recurring subscriptions; complete boost placement/expiry, lead credits and featured business profiles.');
bullet('Add WhatsApp Business lead alerts if selected for release.');
p('D1: money/ledger rules. D2: checkout/wallet/subscription screens. Both test failures and retries. Current payment provider is for development.',8.7,true);
h('7. Later features — separate projects');
bullet('AI price suggestions; identity/liveness verification beyond manual document review.');
bullet('Buyer payment holds, disputes and payouts — separate from the seller spending wallet.');
bullet('Arabic/RTL and other languages; 360° tours; advanced trust/fraud dashboards and scale testing.');
bullet('Shipping only if the business chooses it.');
h('Decisions needed now');
p('Confirm mobile framework, launch country/currency, storage/hosting, seller fees/quotas, rating eligibility and support ownership. Agree provider costs/accounts before scheduling integrations.');
p('Priority: finish a reliable free web marketplace, then expand. Preserve working features. This checklist summarizes the review; it does not certify every endpoint.',9,true);
const count=doc.bufferedPageRange().count;
if(count!==2)throw new Error('Expected two pages, got '+count);
for(let i=0;i<count;i++){doc.switchToPage(i);doc.font('Body').fontSize(8).fillColor('#5b6b78').text(`Classified Marketplace  |  Two-developer plan                                      ${i+1} / ${count}`,44,doc.page.height-28,{width:w,lineBreak:false});}
doc.end();out.on('finish',()=>console.log(JSON.stringify({pages:count,file:base+'.pdf'})));

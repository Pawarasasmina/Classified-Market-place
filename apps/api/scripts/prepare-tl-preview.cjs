// The repository's first migration references pre-existing User and Listing
// tables. Bootstrap only the dedicated disposable Render database from Prisma.
const { execFileSync } = require('node:child_process');

const url = new URL(process.env.DATABASE_URL);
if (
  process.env.TL_PREVIEW !== 'true' ||
  process.env.RENDER !== 'true' ||
  url.protocol !== 'postgresql:' ||
  !url.hostname.startsWith('dpg-') ||
  url.pathname !== '/classified_tl_preview'
) {
  throw new Error('Expected the dedicated Render TL preview database.');
}

execFileSync(process.execPath, [require.resolve('prisma'), 'db', 'push', '--skip-generate'], {
  stdio: 'inherit',
});

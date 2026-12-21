import { PrismaService } from '../../prisma/prisma.service';
import { ListingsService } from '../listings.service';

async function main() {
  const db = new PrismaService();
  try {
    await db.$connect();
    const candidates = await db.transaction.groupBy({
      by: ['provider', 'status'],
      where: {
        type: 'LISTING_FEE',
        status: { in: ['PENDING', 'SUCCEEDED'] },
        listing: { status: { in: ['PENDING', 'REJECTED'] }, approvedAt: null },
      },
      _count: { _all: true },
    });
    console.log(
      JSON.stringify({
        mode: process.argv.includes('--apply') ? 'apply' : 'dry-run',
        candidates,
      }),
    );
    if (!process.argv.includes('--apply')) return;
    const service = new ListingsService(db);
    for (;;) {
      const result = await service.reconcileLegacyListingCharges();
      console.log(JSON.stringify(result));
      if (!result.processed || result.results.some((item) => item.error)) break;
    }
  } finally {
    await db.$disconnect();
  }
}

void main().catch(() => {
  console.error(
    'Reconciliation could not complete. Check database connectivity and run the dry-run again.',
  );
  process.exitCode = 1;
});

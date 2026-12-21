import { PrismaService } from '../../prisma/prisma.service';
import { hasAnyAdminPermission } from '../../common/admin-permissions';
import { hasQualifyingSellerInteraction } from '../rating-eligibility';
import { RatingsService } from '../ratings.service';

async function main() {
  const db = new PrismaService();
  const apply = process.argv.includes('--apply');
  const service = new RatingsService(db);
  const sellers = new Set<string>();
  let lastId: string | undefined;
  let checked = 0,
    ineligible = 0;
  try {
    await db.$connect();
    for (;;) {
      const ratings = await db.sellerRating.findMany({
        where: lastId ? { id: { gt: lastId } } : {},
        orderBy: { id: 'asc' },
        take: 100,
        include: { rater: { select: { role: true } } },
      });
      if (!ratings.length) break;
      for (const rating of ratings) {
        checked++;
        sellers.add(rating.sellerId);
        if (rating.reviewStatus !== 'APPROVED') continue;
        const eligible =
          rating.raterId !== rating.sellerId &&
          !hasAnyAdminPermission(rating.rater.role) &&
          (await hasQualifyingSellerInteraction(
            db,
            rating.raterId,
            rating.sellerId,
            rating.listingId,
          ));
        if (!eligible) {
          ineligible++;
          if (apply) {
            // Keep the original row and its evidence for later admin review.
            await service.moderateReview(
              { id: 'system:a06-reconciliation' },
              rating.id,
              {
                status: 'HIDDEN',
                note: 'A06 reconciliation: qualifying buyer interaction could not be established',
                expectedUpdatedAt: rating.updatedAt.toISOString(),
              },
            );
          }
        }
      }
      lastId = ratings[ratings.length - 1].id;
    }
    if (apply)
      for (const sellerId of sellers)
        await service.refreshSellerSummary(sellerId);
    console.log(
      JSON.stringify({
        mode: apply ? 'apply' : 'dry-run',
        checked,
        ineligibleApprovedRatings: ineligible,
        sellers: sellers.size,
      }),
    );
  } finally {
    await db.$disconnect();
  }
}

void main().catch(() => {
  console.error(
    'Rating reconciliation could not complete. Check database connectivity or concurrent moderation and rerun the dry-run.',
  );
  process.exitCode = 1;
});

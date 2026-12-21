import { withSellerQuotaLock } from '../common/seller-quota-lock';
import { hasQualifyingSellerInteraction } from './rating-eligibility';
import {
  ForbiddenException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus, SellerReviewStatus, Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { hasAnyAdminPermission } from '../common/admin-permissions';
import { PrismaService } from '../prisma/prisma.service';
import { UsersIndexer } from '../search/indexers/users.indexer';
import { ModerateSellerReviewDto } from './dto/moderate-seller-review.dto';
import { UpsertSellerRatingDto } from './dto/upsert-seller-rating.dto';

type ActingUser = {
  id: string;
  role: string;
};

const rateableStatuses: ListingStatus[] = [
  ListingStatus.ACTIVE,
  ListingStatus.SOLD,
];

const publicRatingSelect = {
  id: true,
  sellerId: true,
  raterId: true,
  listingId: true,
  stars: true,
  review: true,
  reviewStatus: true,
  createdAt: true,
  updatedAt: true,
  listing: { select: { id: true, title: true } },
  rater: { select: { id: true, displayName: true, avatarUrl: true } },
} satisfies Prisma.SellerRatingSelect;

@Injectable()
export class RatingsService {
  private readonly logger = new Logger(RatingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications?: NotificationsService,
    private readonly usersIndexer?: UsersIndexer,
  ) {}

  private async synchronizeSellerSearchProjection(sellerId: string) {
    if (!this.usersIndexer) return;
    try {
      const [user, activeListings, summary] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: sellerId },
          include: {
            sellerProfile: { include: { privilegeTier: true } },
            _count: { select: { listings: true } },
          },
        }),
        this.prisma.listing.count({
          where: { sellerId, status: ListingStatus.ACTIVE },
        }),
        this.buildSellerSummary(sellerId),
      ]);
      if (!user) return;
      await this.usersIndexer.indexUser({
        ...user,
        averageRating: summary.averageRating,
        totalReviews: summary.reviewCount,
        activeListings,
        reputationScore: summary.reputationScore,
      });
    } catch (error) {
      this.logger.error(
        `Could not synchronize seller rating projection: ${this.getSafeElasticsearchErrorMessage(error)}`,
      );
    }
  }

  private getSafeElasticsearchErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown Elasticsearch error';
  }

  async getSellerSummary(sellerId: string) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { id: true },
    });

    if (!seller) {
      throw new NotFoundException('Seller not found');
    }

    return this.buildSellerSummary(sellerId);
  }

  async listAdminSummaries() {
    const summaries = await this.prisma.sellerRating.groupBy({
      by: ['sellerId'],
      where: { reviewStatus: SellerReviewStatus.APPROVED },
      _avg: { stars: true },
      _count: { _all: true, review: true },
    });
    return summaries.map((row) => ({
      sellerId: row.sellerId,
      averageRating: this.roundRating(row._avg.stars),
      ratingCount: row._count._all,
      reviewCount: row._count.review,
      reputationScore: this.toReputationScore(row._avg.stars),
    }));
  }

  listAdminReviews(status?: SellerReviewStatus) {
    return this.prisma.sellerRating.findMany({
      where: {
        ...(status ? { reviewStatus: status } : {}),
      },
      orderBy: [{ reviewStatus: 'asc' }, { updatedAt: 'desc' }],
      take: 100,
      include: {
        listing: {
          select: { id: true, title: true },
        },
        seller: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
        rater: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
      },
    });
  }

  listSellerReviews(sellerId: string) {
    return this.prisma.sellerRating.findMany({
      where: {
        sellerId,
        review: { not: null },
        reviewStatus: SellerReviewStatus.APPROVED,
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: publicRatingSelect,
    });
  }

  getMyListingRating(raterId: string, listingId: string) {
    return this.prisma.sellerRating.findUnique({
      where: {
        raterId_listingId: {
          raterId,
          listingId,
        },
      },
    });
  }

  async listReceived(sellerId: string) {
    return this.prisma.sellerRating.findMany({
      where: {
        sellerId,
        reviewStatus: SellerReviewStatus.APPROVED,
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: publicRatingSelect,
    });
  }

  async getListingRatingEligibility(actor: ActingUser, listingId: string) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: { sellerId: true, status: true },
    });
    if (!listing || !rateableStatuses.includes(listing.status))
      return {
        eligible: false,
        reason: 'This listing is not currently available for ratings.',
      };
    if (listing.sellerId === actor.id || hasAnyAdminPermission(actor.role))
      return {
        eligible: false,
        reason: 'You cannot rate your own seller profile or rate as staff.',
      };
    const eligible = await hasQualifyingSellerInteraction(
      this.prisma,
      actor.id,
      listing.sellerId,
      listingId,
    );
    return {
      eligible,
      reason: eligible
        ? null
        : 'Exchange messages with the seller or have your offer accepted before rating this listing.',
    };
  }

  async upsertListingRating(
    actor: ActingUser,
    listingId: string,
    dto: UpsertSellerRatingDto,
  ) {
    if (hasAnyAdminPermission(actor.role)) {
      throw new ForbiddenException('Administrators cannot rate sellers');
    }

    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
      select: {
        id: true,
        title: true,
        sellerId: true,
        status: true,
      },
    });

    if (!listing || !rateableStatuses.includes(listing.status)) {
      throw new NotFoundException('Rateable listing not found');
    }

    if (listing.sellerId === actor.id) {
      throw new ForbiddenException('You cannot rate your own seller profile');
    }

    const { existing, review, reviewChanged, reviewStatus, rating, summary } =
      await withSellerQuotaLock(this.prisma, listing.sellerId, async (tx) => {
        if (
          !(await hasQualifyingSellerInteraction(
            tx,
            actor.id,
            listing.sellerId,
            listingId,
          ))
        ) {
          throw new ForbiddenException(
            'A qualifying interaction with this seller is required before rating',
          );
        }
        const existing = await tx.sellerRating.findUnique({
          where: {
            raterId_listingId: {
              raterId: actor.id,
              listingId,
            },
          },
        });
        const review = dto.review?.trim() || null;
        const reviewChanged = existing?.review !== review;
        const contentChanged =
          reviewChanged ||
          Boolean(existing && existing.stars !== dto.stars) ||
          existing?.reviewModerationNote === 'Withdrawn by buyer';
        const reviewStatus = existing
          ? contentChanged
            ? SellerReviewStatus.PENDING
            : existing.reviewStatus
          : review
            ? SellerReviewStatus.PENDING
            : SellerReviewStatus.APPROVED;
        const reviewModerationFields = contentChanged
          ? {
              reviewModerationNote: null,
              reviewModeratedAt: null,
              reviewModeratedById: null,
            }
          : {};

        const rating = await tx.sellerRating.upsert({
          where: {
            raterId_listingId: {
              raterId: actor.id,
              listingId,
            },
          },
          update: {
            stars: dto.stars,
            review,
            reviewStatus,
            ...reviewModerationFields,
          },
          create: {
            listingId,
            sellerId: listing.sellerId,
            raterId: actor.id,
            stars: dto.stars,
            review,
            reviewStatus,
          },
        });
        const summary = await this.syncSellerSummary(listing.sellerId, tx);
        return {
          existing,
          review,
          reviewChanged,
          reviewStatus,
          rating,
          summary,
        };
      });
    await this.synchronizeSellerSearchProjection(listing.sellerId);

    if (!existing || existing.stars !== dto.stars || reviewChanged) {
      try {
        await this.notifications?.notifySellerRated({
          userId: listing.sellerId,
          actorId: actor.id,
          ratingId: rating.id,
          version: rating.updatedAt,
          listingId,
          listingTitle: listing.title,
          stars: dto.stars,
          review: reviewStatus === SellerReviewStatus.APPROVED ? review : null,
          reviewStatus,
          updated: Boolean(existing),
          averageRating: summary.averageRating,
          ratingCount: summary.ratingCount,
        });
      } catch {
        this.logger.warn(
          `Could not persist seller review notification for ${rating.id}`,
        );
      }
    }

    return { rating, summary };
  }

  async removeListingRating(raterId: string, listingId: string) {
    const existing = await this.prisma.sellerRating.findUnique({
      where: { raterId_listingId: { raterId, listingId } },
    });
    if (!existing) throw new NotFoundException('Rating not found');
    const summary = await withSellerQuotaLock(
      this.prisma,
      existing.sellerId,
      async (tx) => {
        await tx.sellerRating.update({
          where: { id: existing.id },
          data: {
            review: null,
            reviewStatus: SellerReviewStatus.HIDDEN,
            reviewModerationNote: 'Withdrawn by buyer',
            reviewModeratedAt: new Date(),
            reviewModeratedById: raterId,
          },
        });
        return this.syncSellerSummary(existing.sellerId, tx);
      },
    );
    await this.synchronizeSellerSearchProjection(existing.sellerId);
    return { deleted: true, summary };
  }

  async moderateReview(
    actor: { id: string },
    ratingId: string,
    dto: ModerateSellerReviewDto,
  ) {
    const existing = await this.prisma.sellerRating.findUnique({
      where: { id: ratingId },
    });
    if (!existing) throw new NotFoundException('Seller review not found');
    const result = await withSellerQuotaLock(
      this.prisma,
      existing.sellerId,
      async (tx) => {
        const current = await tx.sellerRating.findUnique({
          where: { id: ratingId },
        });
        if (!current) throw new NotFoundException('Seller review not found');
        if (
          dto.expectedUpdatedAt &&
          current.updatedAt.getTime() !==
            new Date(dto.expectedUpdatedAt).getTime()
        )
          throw new ConflictException(
            'This review changed. Reload before moderating it.',
          );
        if (
          dto.status === SellerReviewStatus.APPROVED &&
          (current.raterId === current.sellerId ||
            !(await hasQualifyingSellerInteraction(
              tx,
              current.raterId,
              current.sellerId,
              current.listingId,
            )))
        ) {
          throw new ForbiddenException(
            'This rating has no qualifying interaction and cannot be approved',
          );
        }
        const rating = await tx.sellerRating.update({
          where: { id: ratingId },
          data: {
            reviewStatus: dto.status,
            reviewModerationNote: dto.note?.trim() || null,
            reviewModeratedAt: new Date(),
            reviewModeratedById: actor.id,
          },
          include: {
            listing: { select: { id: true, title: true } },
            seller: {
              select: { id: true, displayName: true, avatarUrl: true },
            },
            rater: { select: { id: true, displayName: true, avatarUrl: true } },
          },
        });
        return {
          rating,
          summary: await this.syncSellerSummary(existing.sellerId, tx),
        };
      },
    );
    await this.synchronizeSellerSearchProjection(existing.sellerId);
    return result.rating;
  }

  async deleteReview(actor: { id: string }, ratingId: string) {
    const existing = await this.prisma.sellerRating.findUnique({
      where: { id: ratingId },
    });
    if (!existing) throw new NotFoundException('Seller review not found');
    const result = await withSellerQuotaLock(
      this.prisma,
      existing.sellerId,
      async (tx) => {
        const rating = await tx.sellerRating.update({
          where: { id: ratingId },
          data: {
            review: null,
            reviewStatus: SellerReviewStatus.HIDDEN,
            reviewModerationNote: 'Removed by moderator',
            reviewModeratedAt: new Date(),
            reviewModeratedById: actor.id,
          },
        });
        return {
          rating,
          summary: await this.syncSellerSummary(existing.sellerId, tx),
        };
      },
    );
    await this.synchronizeSellerSearchProjection(existing.sellerId);
    return result.rating;
  }

  async refreshSellerSummary(sellerId: string) {
    const summary = await withSellerQuotaLock(this.prisma, sellerId, (tx) =>
      this.syncSellerSummary(sellerId, tx),
    );
    await this.synchronizeSellerSearchProjection(sellerId);
    return summary;
  }

  private async buildSellerSummary(
    sellerId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const aggregate = await db.sellerRating.aggregate({
      where: { sellerId, reviewStatus: SellerReviewStatus.APPROVED },
      _avg: { stars: true },
      _count: { _all: true, review: true },
    });
    return {
      sellerId,
      averageRating: this.roundRating(aggregate._avg.stars),
      ratingCount: aggregate._count._all,
      reviewCount: aggregate._count.review,
      reputationScore: this.toReputationScore(aggregate._avg.stars),
    };
  }

  private async syncSellerSummary(
    sellerId: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const summary = await this.buildSellerSummary(sellerId, db);

    await db.user.update({
      where: { id: sellerId },
      data: { reputationScore: summary.reputationScore },
    });

    return summary;
  }

  private roundRating(average: number | null) {
    return average == null ? null : Number(average.toFixed(1));
  }

  private toReputationScore(average: number | null) {
    return average == null ? 0 : Math.round(average * 20);
  }
}

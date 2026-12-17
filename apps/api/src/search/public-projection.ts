import type { Prisma } from '@prisma/client';
export const listingReindexInclude = {
  category: true,
  seller: {
    select: {
      id: true,
      displayName: true,
      emailVerified: true,
      phoneVerified: true,
      role: true,
      sellerPriorityTier: true,
      reputationScore: true,
      createdAt: true,
      updatedAt: true,
      sellerProfile: {
        select: { status: true, verifiedSellerStatus: true },
      },
    },
  },
  images: {
    orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }],
  },
  _count: {
    select: {
      views: true,
      savedBy: true,
    },
  },
} satisfies Prisma.ListingInclude;

export const userReindexSelect = {
  id: true,
  displayName: true,
  avatarUrl: true,
  role: true,
  sellerPriorityTier: true,
  reputationScore: true,
  createdAt: true,
  updatedAt: true,
  deactivatedAt: true,
  sellerProfile: { select: { status: true, verifiedSellerStatus: true } },
} satisfies Prisma.UserSelect;

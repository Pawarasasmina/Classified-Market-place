import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ListingStatus,
  MessageType,
  Prisma,
  SellerPriorityTier,
} from '@prisma/client';
import { SessionEventsService } from '../auth/session-events.service';
import { ListingsIndexer } from '../search/indexers/listings.indexer';
import { publicListingWhere } from '../listings/listing-visibility';
import * as bcrypt from 'bcrypt';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersIndexer } from '../search/indexers/users.indexer';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateUserDto } from './dto/update-user.dto';

type BcryptModule = {
  hash(data: string, saltOrRounds: string | number): Promise<string>;
  compare(data: string, encrypted: string): Promise<boolean>;
};

const bcryptLib = bcrypt as BcryptModule;

function sanitizeUser(user: {
  id: string;
  email: string;
  displayName: string;
  passwordHash?: string | null;
  googleId?: string | null;
  avatarUrl: string | null;
  bio: string | null;
  location: string | null;
  role: string;
  sellerPriorityTier: SellerPriorityTier;
  phone: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  reputationScore: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  const { passwordHash: _passwordHash, ...safeUser } = user;
  void _passwordHash;

  return safeUser;
}

const safeUserSelect = {
  id: true,
  email: true,
  googleId: true,
  phone: true,
  displayName: true,
  avatarUrl: true,
  bio: true,
  location: true,
  emailVerified: true,
  phoneVerified: true,
  role: true,
  sellerPriorityTier: true,
  reputationScore: true,
  createdAt: true,
  updatedAt: true,
  sellerProfile: {
    include: {
      privilegeTier: true,
      badgeAssignments: {
        include: {
          badgeType: true,
        },
        orderBy: [{ assignedAt: 'desc' as const }],
      },
    },
  },
};

const listingInclude = {
  category: true,
  seller: {
    select: safeUserSelect,
  },
  images: {
    orderBy: [{ isPrimary: 'desc' as const }, { sortOrder: 'asc' as const }],
  },
};

function normalizeAdminRole(role: string | undefined) {
  if (!role) {
    return undefined;
  }

  return role.toUpperCase();
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications?: NotificationsService,
    private readonly usersIndexer?: UsersIndexer,
    private readonly sessionEvents?: SessionEventsService,
    private readonly listingsIndexer?: ListingsIndexer,
  ) {}

  private async synchronizeUserSearchProjection(user: unknown, action: string) {
    const userId = this.readUserId(user);

    if (!this.usersIndexer) {
      this.logger.warn(
        `User Elasticsearch sync skipped${userId ? ` for ${userId}` : ''}: indexer is unavailable`,
      );
      return;
    }

    try {
      await this.usersIndexer.indexUser(user);
      this.logger.log(
        `User ${userId ?? 'unknown'} indexed in Elasticsearch after ${action}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to synchronize user ${userId ?? 'unknown'} with Elasticsearch after ${action}: ${this.getSafeElasticsearchErrorMessage(error)}`,
      );
    }
  }

  private async deleteUserSearchProjection(userId: string, action: string) {
    if (!this.usersIndexer) {
      this.logger.warn(
        `User Elasticsearch delete skipped for ${userId}: indexer is unavailable`,
      );
      return;
    }

    try {
      await this.usersIndexer.deleteUser(userId);
      this.logger.log(
        `User ${userId} deleted from Elasticsearch after ${action}`,
      );
    } catch (error) {
      this.logger.error(
        `Failed to delete user ${userId} from Elasticsearch after ${action}: ${this.getSafeElasticsearchErrorMessage(error)}`,
      );
    }
  }

  private readUserId(user: unknown) {
    return user &&
      typeof user === 'object' &&
      'id' in user &&
      typeof user.id === 'string'
      ? user.id
      : undefined;
  }

  private getSafeElasticsearchErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
    }

    return 'Unknown Elasticsearch error';
  }

  private async getAdminUserStats(userId: string) {
    const [
      totalListings,
      activeListings,
      pendingListings,
      pausedListings,
      rejectedListings,
      deletedListings,
      bookingCount,
      offerCount,
    ] = await Promise.all([
      this.prisma.listing.count({ where: { sellerId: userId } }),
      this.prisma.listing.count({
        where: { sellerId: userId, status: ListingStatus.ACTIVE },
      }),
      this.prisma.listing.count({
        where: { sellerId: userId, status: ListingStatus.PENDING },
      }),
      this.prisma.listing.count({
        where: { sellerId: userId, status: ListingStatus.PAUSED },
      }),
      this.prisma.listing.count({
        where: { sellerId: userId, status: ListingStatus.REJECTED },
      }),
      this.prisma.listing.count({
        where: { sellerId: userId, status: ListingStatus.DELETED },
      }),
      this.prisma.conversationParticipant.count({ where: { userId } }),
      this.prisma.message.count({
        where: {
          OR: [
            { senderId: userId, type: MessageType.OFFER },
            { senderId: userId, offerAmount: { not: null } },
            {
              conversation: {
                participants: {
                  some: { userId },
                },
              },
              type: MessageType.OFFER,
            },
            {
              conversation: {
                participants: {
                  some: { userId },
                },
              },
              offerAmount: { not: null },
            },
          ],
        },
      }),
    ]);

    return {
      totalListings,
      activeListings,
      pendingListings,
      pausedListings,
      rejectedListings,
      deletedListings,
      bookingCount,
      offerCount,
    };
  }

  private async attachAdminUserStats<T extends { id: string }>(user: T) {
    return {
      ...user,
      adminStats: await this.getAdminUserStats(user.id),
    };
  }

  async getCurrentUser(userId: string) {
    const user = await this.prisma.withConnectionRetry(
      () =>
        this.prisma.user.findUnique({
          where: { id: userId },
          select: safeUserSelect,
        }),
      'Database is temporarily unavailable while loading the current user.',
    );

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return sanitizeUser(user);
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        sellerProfile: {
          include: {
            privilegeTier: true,
            badgeAssignments: {
              include: {
                badgeType: true,
              },
              orderBy: [{ assignedAt: 'desc' }],
            },
          },
        },
        listings: {
          where: publicListingWhere(),
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: {
            images: {
              orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
            },
            category: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return {
      ...sanitizeUser(user),
      listings: user.listings,
    };
  }

  async findChatUsers(currentUserId: string, roles?: string[]) {
    const users = await this.prisma.user.findMany({
      where: {
        id: {
          not: currentUserId,
        },
        ...(roles?.length ? { role: { in: roles } } : {}),
      },
      orderBy: {
        displayName: 'asc',
      },
      take: 100,
    });

    return users.map((user) => sanitizeUser(user));
  }

  async findAllForAdmin() {
    const users = await this.prisma.user.findMany({
      select: safeUserSelect,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return Promise.all(
      users.map((user) => this.attachAdminUserStats(sanitizeUser(user))),
    );
  }

  async listForAdmin() {
    return this.findAllForAdmin();
  }

  async findOneForAdmin(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: safeUserSelect,
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return this.attachAdminUserStats(sanitizeUser(user));
  }

  async updateForAdmin(userId: string, updateUserDto: AdminUpdateUserDto) {
    return this.adminUpdateUser(userId, updateUserDto);
  }

  async adminUpdateUser(
    userId: string,
    dto: AdminUpdateUserDto,
    actorId?: string | null,
  ) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        displayName: dto.displayName ?? dto.name,
        phone: dto.phone,
        avatarUrl: dto.avatarUrl,
        bio: dto.bio,
        location: dto.location,
        role: normalizeAdminRole(dto.role),
        emailVerified: dto.emailVerified ?? dto.isEmailVerified,
        phoneVerified: dto.phoneVerified ?? dto.isPhoneVerified,
        sellerPriorityTier: dto.sellerPriorityTier,
      },
    });

    if (
      dto.sellerPriorityTier !== undefined &&
      existingUser.sellerPriorityTier !== user.sellerPriorityTier
    ) {
      await this.notifications?.notifySellerAccountDecision({
        userId,
        actorId,
        version: user.updatedAt,
        previousTier: existingUser.sellerPriorityTier,
        nextTier: user.sellerPriorityTier,
      });
    }

    await this.synchronizeUserSearchProjection(user, 'admin update');

    return this.attachAdminUserStats(sanitizeUser(user));
  }

  async findListingsForAdmin(userId: string) {
    await this.findOneForAdmin(userId);

    return this.prisma.listing.findMany({
      where: { sellerId: userId },
      orderBy: { createdAt: 'desc' },
      include: listingInclude,
    });
  }

  async findBookingsForAdmin(userId: string) {
    await this.findOneForAdmin(userId);

    return this.prisma.conversation.findMany({
      where: {
        participants: {
          some: { userId },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        listing: {
          include: listingInclude,
        },
        participants: {
          include: {
            user: {
              select: safeUserSelect,
            },
          },
          orderBy: { joinedAt: 'asc' },
        },
        messages: {
          where: {
            OR: [{ type: MessageType.OFFER }, { offerAmount: { not: null } }],
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: {
            sender: {
              select: safeUserSelect,
            },
          },
        },
      },
    });
  }

  async updateCurrentUser(userId: string, updateUserDto: UpdateUserDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const phoneChanged =
      typeof updateUserDto.phone === 'string' &&
      updateUserDto.phone !== existingUser.phone;

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        displayName: updateUserDto.displayName,
        phone: updateUserDto.phone,
        avatarUrl: updateUserDto.avatarUrl,
        bio: updateUserDto.bio,
        location: updateUserDto.location,
        ...(phoneChanged
          ? {
              phoneVerified: false,
              phoneVerificationStatus: 'NOT_REQUESTED',
              phoneVerificationRequestedAt: null,
              phoneVerifiedAt: null,
            }
          : {}),
      },
    });

    await this.synchronizeUserSearchProjection(user, 'profile update');

    return sanitizeUser(user);
  }

  async changePassword(userId: string, changePasswordDto: ChangePasswordDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    if (
      changePasswordDto.confirmPassword &&
      changePasswordDto.confirmPassword !== changePasswordDto.newPassword
    ) {
      throw new BadRequestException('Passwords do not match');
    }

    if (existingUser.passwordHash) {
      if (!changePasswordDto.currentPassword) {
        throw new BadRequestException('Current password is required');
      }

      const currentPasswordMatches = await bcryptLib.compare(
        changePasswordDto.currentPassword,
        existingUser.passwordHash,
      );

      if (!currentPasswordMatches) {
        throw new UnauthorizedException('Current password is incorrect');
      }

      const isSamePassword = await bcryptLib.compare(
        changePasswordDto.newPassword,
        existingUser.passwordHash,
      );

      if (isSamePassword) {
        throw new BadRequestException(
          'New password must be different from your current password',
        );
      }
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          passwordHash: await bcryptLib.hash(changePasswordDto.newPassword, 10),
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: {
          revokedAt: new Date(),
          revokedReason: 'password_changed',
        },
      }),
      this.prisma.passwordResetToken.deleteMany({ where: { userId } }),
      this.prisma.authAuditLog.create({
        data: {
          userId,
          email: existingUser.email,
          event: existingUser.passwordHash
            ? 'password_changed'
            : 'password_set',
        },
      }),
    ]);

    this.sessionEvents?.revoke({ userId });
    return { message: 'Password updated successfully' };
  }

  async deactivateCurrentUser(userId: string) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          deactivatedAt: now,
          email: `deleted-${userId}@deleted.invalid`,
          googleId: null,
          displayName: 'Account Deleted',
          passwordHash: null,
          phone: null,
          avatarUrl: null,
          bio: null,
          location: null,
          emailVerified: false,
          phoneVerified: false,
          phoneVerificationStatus: 'NOT_REQUESTED',
          phoneVerificationRequestedAt: null,
          phoneVerifiedAt: null,
          lastLoginAt: null,
          lastFailedLoginAt: null,
          failedLoginAttempts: 0,
          lockedUntil: null,
          sellerPriorityTier: SellerPriorityTier.NONE,
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId },
        data: {
          revokedAt: now,
          revokedReason: 'account_deleted',
          deviceName: null,
          userAgent: null,
          ipAddress: null,
        },
      }),
      this.prisma.passwordResetToken.deleteMany({ where: { userId } }),
      this.prisma.emailVerificationToken.deleteMany({ where: { userId } }),
      this.prisma.phoneOtpChallenge.deleteMany({ where: { userId } }),
      this.prisma.sellerProfile.updateMany({
        where: { userId },
        data: {
          status: 'SUSPENDED',
          verifiedSellerStatus: 'NOT_REQUESTED',
          formAnswers: Prisma.DbNull,
          requestMetadata: Prisma.DbNull,
          reviewMetadata: Prisma.DbNull,
          reviewNotes: null,
          rejectionReason: null,
        },
      }),
      this.prisma.sellerDocumentSubmission.updateMany({
        where: { sellerProfile: { userId } },
        data: {
          answers: Prisma.DbNull,
          files: Prisma.DbNull,
          reviewMetadata: Prisma.DbNull,
          reviewNotes: null,
          rejectionReason: null,
        },
      }),
      this.prisma.authAuditLog.updateMany({
        where: { OR: [{ userId }, { email: existingUser.email }] },
        data: {
          email: null,
          ipAddress: null,
          userAgent: null,
          metadata: Prisma.DbNull,
        },
      }),
      this.prisma.auditLog.updateMany({
        where: {
          OR: [{ actorId: userId }, { entityType: 'user', entityId: userId }],
        },
        data: {
          ipAddress: null,
          userAgent: null,
          requestBody: Prisma.DbNull,
          requestParams: Prisma.DbNull,
          requestQuery: Prisma.DbNull,
          responseSummary: Prisma.DbNull,
          errorMessage: null,
        },
      }),
      this.prisma.notification.updateMany({
        where: { actorId: userId },
        data: { title: 'Account Deleted', body: null, metadata: Prisma.DbNull },
      }),
      this.prisma.authAuditLog.create({
        data: {
          userId,
          event: 'account_deactivated',
        },
      }),
    ]);
    this.sessionEvents?.revoke({ userId });

    await this.deleteUserSearchProjection(userId, 'account deactivation');
    if (this.listingsIndexer) {
      const listings = await this.prisma.listing.findMany({
        where: { sellerId: userId },
        include: listingInclude,
      });
      for (const listing of listings) {
        await this.listingsIndexer.indexListing(listing).catch(() => {
          this.logger.error(
            `Failed to anonymize listing search projection ${listing.id}`,
          );
        });
      }
    }

    return { message: 'Account deactivated successfully' };
  }
}

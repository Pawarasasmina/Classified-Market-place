import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// A database row lock coordinates all API processes, including draft publishing.
// Counts and writes must use the supplied transaction after acquiring the lock.
export function withSellerQuotaLock<T>(
  prisma: PrismaService,
  sellerId: string,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${sellerId} FOR NO KEY UPDATE`;
      return work(tx);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 10000,
      timeout: 30000,
    },
  );
}

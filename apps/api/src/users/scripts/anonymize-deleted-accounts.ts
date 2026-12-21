import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService } from '../users.service';

// Explicit maintenance operation: never run as part of application startup.
async function main() {
  await ConfigModule.forRoot();
  const prisma = new PrismaService();
  const apply = process.argv.includes('--apply');
  try {
    const accounts = await prisma.user.findMany({
      where: { deactivatedAt: { not: null } },
      select: { id: true },
    });
    console.log(
      `${accounts.length} deleted accounts found. Mode: ${apply ? 'apply' : 'dry run'}.`,
    );
    if (!apply) return;
    const users = new UsersService(prisma);
    for (const account of accounts) {
      await users.deactivateCurrentUser(account.id);
    }
    console.log(
      'Account identity backfill completed. Reindex search projections before release.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch(() => {
  console.error(
    'Account identity backfill failed. Check database access and retry before release.',
  );
  process.exitCode = 1;
});

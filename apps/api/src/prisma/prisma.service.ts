import {
  INestApplication,
  Injectable,
  ServiceUnavailableException,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { isPrismaConnectionError } from './prisma-errors';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  async onModuleInit() {
    await this.$connect();
  }

  async withConnectionRetry<T>(
    operation: () => Promise<T>,
    unavailableMessage = 'Database is temporarily unavailable. Please try again shortly.',
  ) {
    try {
      return await operation();
    } catch (error) {
      if (!isPrismaConnectionError(error)) {
        throw error;
      }
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await this.$disconnect().catch(() => undefined);
        await this.$connect();
        return await operation();
      } catch (retryError) {
        if (!isPrismaConnectionError(retryError)) {
          throw retryError;
        }

        if (attempt < 1) {
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
          continue;
        }
      }
    }

    throw new ServiceUnavailableException(unavailableMessage);
  }

  async enableShutdownHooks(app: INestApplication) {
    process.on('beforeExit', async () => {
      await app.close();
    });
  }
}

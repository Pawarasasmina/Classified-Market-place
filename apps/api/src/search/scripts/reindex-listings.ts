import 'dotenv/config';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import elasticsearchConfig from '../../config/elasticsearch.config';
import { validateEnvironment } from '../../config/environment.validation';
import { PrismaModule } from '../../prisma/prisma.module';
import { ReindexListingsJob } from '../jobs/reindex-listings.job';
import { SearchModule } from '../search.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [elasticsearchConfig],
      validate: validateEnvironment,
    }),
    PrismaModule,
    SearchModule,
  ],
})
class ReindexListingsCliModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(
    ReindexListingsCliModule,
  );

  try {
    await app.get(ReindexListingsJob).run();
  } finally {
    await app.close();
  }
}

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to reindex listings: ${message}`);
    process.exit(1);
  });

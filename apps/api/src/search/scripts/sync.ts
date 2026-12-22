import 'dotenv/config';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { Client } from '@elastic/elasticsearch';
import elasticsearchConfig from '../../config/elasticsearch.config';
import { PrismaModule } from '../../prisma/prisma.module';
import { ELASTICSEARCH_CLIENT } from '../elasticsearch.constants';
import { SearchModule } from '../search.module';
import { SearchSync } from '../search-sync';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [elasticsearchConfig] }),
    PrismaModule,
    SearchModule,
  ],
})
class SyncModule {}
async function main() {
  const command = process.argv[2] ?? 'status';
  if (!['replay', 'retry', 'status', 'drain'].includes(command))
    throw new Error('Use replay, retry, drain or status');
  if (command !== 'status' && process.env.ELASTICSEARCH_ENABLED === 'false')
    throw new Error('Enable Elasticsearch before processing the index queue');
  process.env.SEARCH_SYNC_ENABLED = 'false';
  const app = await NestFactory.createApplicationContext(SyncModule, {
    logger: ['error', 'warn'],
  });
  try {
    const sync = app.get(SearchSync);
    if (command === 'replay' || command === 'retry')
      await sync.replay(command === 'retry');
    if (command !== 'status')
      while (await sync.drain()) {
        /* process ready batches */
      }
    const metrics = await sync.status();
    console.log(metrics);
    if (command !== 'status' && metrics.pending) process.exitCode = 1;
  } finally {
    await app.get<Client | null>(ELASTICSEARCH_CLIENT)?.close();
    await app.close();
  }
}
void main().catch(() => {
  console.error('Search sync failed');
  process.exitCode = 1;
});

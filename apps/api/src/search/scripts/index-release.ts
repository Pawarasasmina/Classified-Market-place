import 'dotenv/config';
import { Client } from '@elastic/elasticsearch';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import elasticsearchConfig from '../../config/elasticsearch.config';
import { PrismaModule } from '../../prisma/prisma.module';
import { ELASTICSEARCH_CLIENT } from '../elasticsearch.constants';
import { ReindexListingsJob } from '../jobs/reindex-listings.job';
import { ReindexUsersJob } from '../jobs/reindex-users.job';
import { IndexRelease } from '../index-release';
import { SearchModule } from '../search.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [elasticsearchConfig] }),
    PrismaModule,
    SearchModule,
  ],
})
class ReleaseModule {}

async function main() {
  const [command, version, to] = process.argv.slice(2);
  const app = await NestFactory.createApplicationContext(ReleaseModule);
  const client = app.get<Client>(ELASTICSEARCH_CLIENT);
  try {
    const release = new IndexRelease(
      client,
      app.get(ReindexListingsJob),
      app.get(ReindexUsersJob),
    );
    if (command === 'prepare') await release.prepare(version);
    else if (command === 'verify') await release.verify(version);
    else if (command === 'switch') await release.switch(version, to);
    else throw new Error('Use prepare v2, verify v2 or switch v1 v2');
  } finally {
    await client.close();
    await app.close();
  }
}
void main().catch((err: Error) => {
  console.error(err.message);
  process.exitCode = 1;
});

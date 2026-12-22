import 'dotenv/config';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import elasticsearchConfig from '../../config/elasticsearch.config';
import { validateEnvironment } from '../../config/environment.validation';
import { PrismaModule } from '../../prisma/prisma.module';
import { AutocompleteType } from '../dto/autocomplete-query.dto';
import { SearchModule } from '../search.module';
import { ElasticsearchService } from '../elasticsearch.service';
import { SearchService } from '../search.service';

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
class SmokeSearchCliModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(SmokeSearchCliModule);

  try {
    const info = await app.get(ElasticsearchService).getInfo();
    if (!info.version.number.startsWith('8.19.')) {
      throw new Error(
        'Expected Elasticsearch 8.19.x, received ' + info.version.number,
      );
    }
    const searchService = app.get(SearchService);
    const [health, listings, testListings, users, autocomplete] =
      await Promise.all([
        searchService.getHealth(),
        searchService.searchListings({ page: 1, limit: 5 }),
        searchService.searchListings({ q: 'test', page: 1, limit: 5 }),
        searchService.searchUsers({ page: 1, limit: 5 }),
        searchService.autocomplete({
          q: 'te',
          type: AutocompleteType.ALL,
          limit: 5,
        }),
      ]);

    if (
      !health.elasticsearch ||
      autocomplete.meta.source !== 'elasticsearch' ||
      !['green', 'yellow'].includes(health.cluster.status) ||
      !Object.values(health.aliases).every(Boolean)
    ) {
      throw new Error('Cluster unavailable, alias missing or autocomplete used fallback');
    }
    console.log('Live Elasticsearch smoke validation completed.');
    console.log(
      JSON.stringify(
        {
          serverVersion: info.version.number,
          health: {
            status: health.status,
            elasticsearch: health.elasticsearch,
            cluster: health.cluster.status,
            aliases: health.aliases,
          },
          listings: {
            total: listings.meta.total,
            returned: listings.data.length,
            testQueryTotal: testListings.meta.total,
            testQueryReturned: testListings.data.length,
          },
          users: {
            total: users.meta.total,
            returned: users.data.length,
          },
          autocomplete: {
            query: autocomplete.meta.query,
            type: autocomplete.meta.type,
            returned: autocomplete.data.length,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
}

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message =
      error instanceof Error
        ? error.message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@')
        : String(error);
    console.error(`Live Elasticsearch smoke validation failed: ${message}`);
    process.exit(1);
  });

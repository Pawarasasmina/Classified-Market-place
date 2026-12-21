import { MarketplaceSearch } from './marketplace-search';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { elasticsearchClientProvider } from './elasticsearch.client';
import { ElasticsearchService } from './elasticsearch.service';
import { ListingsIndexer } from './indexers/listings.indexer';
import { UsersIndexer } from './indexers/users.indexer';
import { ReindexListingsJob } from './jobs/reindex-listings.job';
import { ReindexUsersJob } from './jobs/reindex-users.job';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [ConfigModule],
  controllers: [SearchController],
  providers: [
    MarketplaceSearch,
    SearchService,
    ElasticsearchService,
    ListingsIndexer,
    UsersIndexer,
    ReindexListingsJob,
    ReindexUsersJob,
    elasticsearchClientProvider,
  ],
  exports: [
    MarketplaceSearch,
    SearchService,
    ElasticsearchService,
    ListingsIndexer,
    UsersIndexer,
    ReindexListingsJob,
    ReindexUsersJob,
    elasticsearchClientProvider,
  ],
})
export class SearchModule {}

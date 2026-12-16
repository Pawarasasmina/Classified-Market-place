import { registerAs } from '@nestjs/config';
import { ElasticsearchConfig } from './types/elasticsearch-config.interface';

export default registerAs(
  'elasticsearch',
  (): ElasticsearchConfig => ({
    node: process.env.ELASTICSEARCH_NODE ?? '',
    apiKey: process.env.ELASTICSEARCH_API_KEY?.trim() || undefined,
    username: process.env.ELASTICSEARCH_USERNAME?.trim() || undefined,
    password: process.env.ELASTICSEARCH_PASSWORD?.trim() || undefined,
    listingsIndex: process.env.ELASTICSEARCH_LISTINGS_INDEX ?? '',
    usersIndex: process.env.ELASTICSEARCH_USERS_INDEX ?? '',
  }),
);

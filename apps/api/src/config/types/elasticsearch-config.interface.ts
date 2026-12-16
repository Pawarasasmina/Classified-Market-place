export interface ElasticsearchConfig {
  node: string;
  apiKey?: string;
  username?: string;
  password?: string;
  listingsIndex: string;
  usersIndex: string;
}

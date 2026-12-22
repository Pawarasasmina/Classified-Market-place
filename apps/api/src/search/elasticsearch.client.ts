import { Client, type ClientOptions } from '@elastic/elasticsearch';
import { type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ELASTICSEARCH_CLIENT } from './elasticsearch.constants';
import { ElasticsearchClientOptions } from './elasticsearch.types';

export function createElasticsearchClient(
  options: ElasticsearchClientOptions,
): Client {
  const clientOptions: ClientOptions = {
    node: options.node,
    maxRetries: 0,
    requestTimeout: 5000,
  };

  if (options.apiKey) {
    clientOptions.auth = {
      apiKey: options.apiKey,
    };
  } else if (options.username || options.password) {
    if (!options.username || !options.password) {
      throw new Error(
        'Both Elasticsearch username and password must be configured when auth is enabled.',
      );
    }

    clientOptions.auth = {
      username: options.username,
      password: options.password,
    };
  }

  return new Client(clientOptions);
}

export function getElasticsearchClientOptions(
  configService: ConfigService,
): ElasticsearchClientOptions {
  return {
    node: getRequiredConfigValue(configService, 'elasticsearch.node'),
    apiKey: getOptionalConfigValue(configService, 'elasticsearch.apiKey'),
    username: getOptionalConfigValue(configService, 'elasticsearch.username'),
    password: getOptionalConfigValue(configService, 'elasticsearch.password'),
  };
}

export const elasticsearchClientProvider: Provider<Client | null> = {
  provide: ELASTICSEARCH_CLIENT,
  inject: [ConfigService],
  useFactory: (configService: ConfigService) =>
    configService.get<string>('ELASTICSEARCH_ENABLED') === 'false'
      ? null
      : createElasticsearchClient(getElasticsearchClientOptions(configService)),
};

function getRequiredConfigValue(configService: ConfigService, key: string) {
  const value = getOptionalConfigValue(configService, key);

  if (!value) {
    throw new Error(`Missing required Elasticsearch configuration: ${key}`);
  }

  return value;
}

function getOptionalConfigValue(configService: ConfigService, key: string) {
  const value = configService.get<string>(key);

  return value?.trim() || undefined;
}

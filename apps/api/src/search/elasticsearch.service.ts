import type { Client, estypes } from '@elastic/elasticsearch';
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ELASTICSEARCH_CLIENT } from './elasticsearch.constants';

type IndexDocumentParams<TDocument> = {
  index: string;
  id: string;
  document: TDocument;
};

type DeleteDocumentParams = {
  index: string;
  id: string;
};

export type ElasticsearchHealthStatus = 'green' | 'yellow' | 'red' | 'unknown';

@Injectable()
export class ElasticsearchService {
  private readonly logger = new Logger(ElasticsearchService.name);

  constructor(
    @Inject(ELASTICSEARCH_CLIENT)
    private readonly client: Client,
  ) {}

  async ping(): Promise<boolean> {
    try {
      const isReachable = await this.client.ping();

      if (!isReachable) {
        this.logger.warn('Elasticsearch ping returned false.');
        return false;
      }

      await this.client.info();
      return true;
    } catch (error) {
      this.logger.warn(
        `Elasticsearch ping failed: ${this.getSafeErrorMessage(error)}`,
      );
      return false;
    }
  }

  async isAvailable(): Promise<boolean> {
    return this.ping();
  }

  async getClusterHealth(): Promise<estypes.ClusterHealthResponse> {
    try {
      return await this.client.cluster.health();
    } catch (error) {
      this.handleElasticsearchError(error, 'get cluster health');
    }
  }

  async getClusterHealthStatus(): Promise<ElasticsearchHealthStatus> {
    try {
      const clusterHealth = await this.client.cluster.health();
      return this.normalizeHealthStatus(clusterHealth.status);
    } catch (error) {
      if (!this.isApiUnavailableError(error)) {
        this.handleElasticsearchError(error, 'get cluster health');
      }

      this.logger.warn(
        'Cluster health API is unavailable; falling back to health report.',
      );
    }

    try {
      const healthReport = await this.client.healthReport({ verbose: false });
      return this.normalizeHealthStatus(healthReport.status);
    } catch (error) {
      this.logger.warn(
        `Elasticsearch health report failed: ${this.getSafeErrorMessage(error)}`,
      );
      return 'unknown';
    }
  }

  async getInfo(): Promise<estypes.InfoResponse> {
    try {
      return await this.client.info();
    } catch (error) {
      this.handleElasticsearchError(error, 'get cluster info');
    }
  }

  async search<TDocument = unknown>(
    params: estypes.SearchRequest,
    requestTimeout?: number,
  ): Promise<estypes.SearchResponse<TDocument>> {
    try {
      return await this.client.search<TDocument>(
        params,
        requestTimeout ? { requestTimeout } : {},
      );
    } catch (error) {
      this.handleElasticsearchError(error, 'execute search request');
    }
  }

  async indexDocument<TDocument = unknown>(
    params: IndexDocumentParams<TDocument>,
  ): Promise<estypes.IndexResponse> {
    try {
      return await this.client.index<TDocument>({
        index: params.index,
        id: params.id,
        document: params.document,
        require_alias: params.index.endsWith('_current'),
        refresh: params.index.endsWith('_current') ? 'wait_for' : false,
      });
    } catch (error) {
      this.handleElasticsearchError(error, 'index document');
    }
  }

  async deleteDocument(
    params: DeleteDocumentParams,
  ): Promise<estypes.DeleteResponse> {
    try {
      return await this.client.delete({
        index: params.index,
        id: params.id,
        refresh: 'wait_for',
      });
    } catch (error) {
      this.handleElasticsearchError(error, 'delete document');
    }
  }

  async backfill(index: string, documents: { id: string }[]) {
    if (!documents.length) return;
    const alias = index.endsWith('_current');
    const response = await this.client.bulk({
      index,
      require_alias: alias,
      refresh: alias ? 'wait_for' : false,
      operations: documents.flatMap((doc) => [{ index: { _id: doc.id } }, doc]),
    });
    if (response.errors)
      throw new Error('Elasticsearch rejected documents for ' + index);
  }

  async bulk(
    operations: estypes.BulkOperationContainer[],
  ): Promise<estypes.BulkResponse> {
    try {
      return await this.client.bulk({
        operations,
      });
    } catch (error) {
      this.handleElasticsearchError(error, 'execute bulk request');
    }
  }

  async indexExists(index: string): Promise<boolean> {
    try {
      return await this.client.indices.exists({ index });
    } catch (error) {
      this.handleElasticsearchError(
        error,
        `check index existence for ${index}`,
      );
    }
  }

  async aliasExists(alias: string): Promise<boolean> {
    try {
      return await this.client.indices.existsAlias({ name: alias });
    } catch (error) {
      this.handleElasticsearchError(
        error,
        `check alias existence for ${alias}`,
      );
    }
  }

  private handleElasticsearchError(error: unknown, context: string): never {
    const message = this.getSafeErrorMessage(error);

    this.logger.error(`Failed to ${context}: ${message}`);

    throw new ServiceUnavailableException(
      `Elasticsearch is unavailable while trying to ${context}.`,
    );
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return this.redactCredentials(error.message);
    }

    return 'Unknown Elasticsearch error';
  }

  private isApiUnavailableError(error: unknown) {
    return this.getSafeErrorMessage(error).includes(
      'api_not_available_exception',
    );
  }

  private normalizeHealthStatus(status: estypes.HealthStatus | undefined) {
    const normalized = typeof status === 'string' ? status.toLowerCase() : '';

    if (
      normalized === 'green' ||
      normalized === 'yellow' ||
      normalized === 'red'
    ) {
      return normalized;
    }

    return 'unknown';
  }

  private redactCredentials(message: string) {
    return message.replace(/\/\/([^/@\s]+)@/g, '//[redacted]@');
  }
}

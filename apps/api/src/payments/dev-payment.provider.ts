import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  CreatePaymentIntentInput,
  PaymentIntent,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider';

@Injectable()
export class DevPaymentProvider implements PaymentProvider {
  readonly name = 'dev';

  createPaymentIntent(
    _input: CreatePaymentIntentInput,
  ): Promise<PaymentIntent> {
    void _input;
    return Promise.reject(
      new ServiceUnavailableException(
        'Gateway checkout is unavailable until a verified payment provider is configured',
      ),
    );
  }

  parseWebhook(_payload: unknown): Promise<PaymentWebhookEvent> {
    void _payload;
    return Promise.reject(
      new ServiceUnavailableException(
        'Development payment webhooks are disabled',
      ),
    );
  }
}

import { Module } from '@nestjs/common';
import { SearchModule } from '../search/search.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DevPaymentProvider } from './dev-payment.provider';
import { PAYMENT_PROVIDER } from './payment-provider';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  imports: [NotificationsModule, SearchModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    DevPaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      useExisting: DevPaymentProvider,
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}

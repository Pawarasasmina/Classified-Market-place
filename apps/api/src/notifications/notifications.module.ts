import { SellerAlertsService } from './seller-alerts.service';
import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, SellerAlertsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}

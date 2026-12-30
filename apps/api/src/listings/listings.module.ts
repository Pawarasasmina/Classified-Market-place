import { MarketMetricsService } from './market-metrics.service';
import { ListingReviewService } from './listing-review.service';
import { ListingReviewController } from './listing-review.controller';
import { SavedSearchesController } from './saved-searches.controller';
import { SavedSearchesService } from './saved-searches.service';
import { MailModule } from '../mail/mail.module';
import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { SearchModule } from '../search/search.module';
import { SellerProfilesModule } from '../seller-profiles/seller-profiles.module';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';

@Module({
  imports: [
    MediaModule,
    MailModule,
    NotificationsModule,
    PaymentsModule,
    SearchModule,
    SellerProfilesModule,
  ],
  controllers: [
    ListingsController,
    SavedSearchesController,
    ListingReviewController,
  ],
  providers: [
    ListingsService,
    SavedSearchesService,
    ListingReviewService,
    MarketMetricsService,
  ],
  exports: [ListingsService],
})
export class ListingsModule {}

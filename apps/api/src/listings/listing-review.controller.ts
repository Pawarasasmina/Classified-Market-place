import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsObject, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { rolesForPermission } from '../common/admin-permissions';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { ListingReviewService } from './listing-review.service';
import { ListingsService } from './listings.service';
import { RecordListingViewDto } from './dto/record-listing-view.dto';

class AppealDto {
  @IsString() @MaxLength(1000) note!: string;
  @IsString() @MaxLength(40) version!: string;
}
class QuoteDto {
  @IsString() @MaxLength(180) slug!: string;
  @IsString() @MaxLength(300) title!: string;
  @IsString() @MaxLength(300) location!: string;
  @IsObject() attributes!: Record<string, unknown>;
}
class RulesDto {
  @IsObject() rules!: Record<string, unknown>;
}

@Controller('listing-insights')
export class ListingReviewController {
  constructor(
    private readonly reviews: ListingReviewService,
    private readonly listings: ListingsService,
  ) {}
  @Get('queue')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_MODERATE'))
  queue(@Query('page') page?: string) {
    return this.reviews.queue(
      Math.min(100000, Math.max(1, parseInt(page ?? '1', 10) || 1)),
    );
  }
  @Post('rules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  rules(@CurrentUser() user: { id: string }, @Body() dto: RulesDto) {
    return this.reviews.configure(user.id, dto.rules);
  }
  @Post(':id/appeal')
  @UseGuards(JwtAuthGuard)
  appeal(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() dto: AppealDto,
  ) {
    return this.listings.appeal(user.id, id, dto.note, dto.version);
  }
  @Post('estimate')
  @UseGuards(JwtAuthGuard)
  quote(@CurrentUser() user: { id: string }, @Body() dto: QuoteDto) {
    return this.reviews.quote(
      user.id,
      dto.slug,
      dto.title,
      dto.location,
      dto.attributes,
    );
  }
  @Post(':id/view')
  @UseGuards(JwtAuthGuard)
  view(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() dto: RecordListingViewDto,
  ) {
    return this.listings.recordView(id, dto, user.id);
  }
  @Get('mine')
  @UseGuards(JwtAuthGuard)
  mine(@CurrentUser() user: { id: string }) {
    return this.listings.recommendations(user.id);
  }
  @Get('discover')
  discover(@Query('listing') listing?: string) {
    return this.listings.recommendations(undefined, listing);
  }
}

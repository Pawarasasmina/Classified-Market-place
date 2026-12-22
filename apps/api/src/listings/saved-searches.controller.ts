import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { QueryListingsDto } from './dto/query-listings.dto';
import { SavedSearchesService } from './saved-searches.service';

class ChannelsDto {
  @IsBoolean() inApp!: boolean;
  @IsBoolean() email!: boolean;
  @IsBoolean() priceDrops!: boolean;
}

@Controller('saved-searches')
@UseGuards(JwtAuthGuard)
export class SavedSearchesController {
  constructor(private readonly searches: SavedSearchesService) {}
  @Get()
  list(@CurrentUser() user: { id: string }) {
    return this.searches.list(user.id);
  }
  @Post()
  save(@CurrentUser() user: { id: string }, @Body() query: QueryListingsDto) {
    return this.searches.save(user.id, query);
  }
  @Patch(':id')
  update(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() channels: ChannelsDto,
  ) {
    return this.searches.update(user.id, id, channels);
  }
  @Delete(':id')
  remove(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.searches.remove(user.id, id);
  }
}

import { Controller, Get, Query } from '@nestjs/common';
import { AutocompleteQueryDto } from './dto/autocomplete-query.dto';
import { SearchListingsDto } from './dto/search-listings.dto';
import { SearchUsersDto } from './dto/search-users.dto';
import type {
  AutocompleteResponse,
  ListingSearchResponse,
  SearchHealthStatus,
  SearchModuleStatus,
  UserSearchResponse,
} from './search.service';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('status')
  getStatus(): SearchModuleStatus {
    return this.searchService.getStatus();
  }

  @Get('health')
  getHealth(): Promise<SearchHealthStatus> {
    return this.searchService.getHealth();
  }

  @Get('autocomplete')
  autocomplete(
    @Query() dto: AutocompleteQueryDto,
  ): Promise<AutocompleteResponse> {
    return this.searchService.autocomplete(dto);
  }

  @Get('listings')
  searchListings(
    @Query() dto: SearchListingsDto,
  ): Promise<ListingSearchResponse> {
    return this.searchService.searchListings(dto);
  }

  @Get('users')
  searchUsers(@Query() dto: SearchUsersDto): Promise<UserSearchResponse> {
    return this.searchService.searchUsers(dto);
  }

  // TODO: Add advanced search endpoints in future Sprint 7 tasks.
}

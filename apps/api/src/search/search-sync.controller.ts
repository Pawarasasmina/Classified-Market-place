import { Controller, Get } from '@nestjs/common';
import { SearchSync } from './search-sync';

@Controller('search/sync')
export class SearchSyncController {
  constructor(private readonly sync: SearchSync) {}
  @Get()
  status() {
    return this.sync.status();
  }
}

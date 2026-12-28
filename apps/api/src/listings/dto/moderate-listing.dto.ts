import { ListingStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength, IsIn } from 'class-validator';

export class ModerateListingDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  version?: string;

  @IsOptional()
  @IsIn(['FALSE_ALERT', 'VIOLATION'])
  label?: 'FALSE_ALERT' | 'VIOLATION';

  @IsEnum(ListingStatus)
  status!: ListingStatus;

  @IsOptional()
  @IsEnum(ListingStatus)
  expectedStatus?: ListingStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

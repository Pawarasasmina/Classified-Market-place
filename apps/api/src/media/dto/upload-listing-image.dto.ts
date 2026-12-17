import { IsOptional, IsUUID, Matches } from 'class-validator';

export class UploadListingImageDto {
  @IsOptional()
  @Matches(/^[a-zA-Z0-9_-]{1,100}$/)
  uploadKey?: string;

  @IsOptional()
  @IsUUID()
  listingId?: string;
}

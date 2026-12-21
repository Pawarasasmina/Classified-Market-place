import {
  IsEnum,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { SellerReviewStatus } from '@prisma/client';

export class ModerateSellerReviewDto {
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;

  @IsEnum(SellerReviewStatus)
  status!: SellerReviewStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

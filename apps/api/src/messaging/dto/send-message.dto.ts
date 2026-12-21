import { MessageType } from '@prisma/client';
import {
  IsEnum,
  IsNumber,
  Matches,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class SendMessageDto {
  @IsEnum(MessageType)
  type!: MessageType;

  @ValidateIf(
    (body: SendMessageDto) =>
      body.type === MessageType.TEXT || body.body != null,
  )
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  listingId?: string;

  @ValidateIf((body: SendMessageDto) => body.type === MessageType.OFFER)
  @IsNumber({ maxDecimalPlaces: 2 })
  offerAmount?: number;

  @ValidateIf((body: SendMessageDto) => body.type === MessageType.OFFER)
  @IsString()
  @Matches(/^[a-zA-Z]{3}$/)
  offerCurrency?: string;
}

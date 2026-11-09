import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContactType } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateContactDto {
  @ApiPropertyOptional({
    description:
      'The client this contact belongs to. Decides which org their record is written to — ' +
      'FNP contacts go to FNP\'s tenant. Omit for the shared, Orbit-native book.',
  })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiProperty() @IsString() @MinLength(1) @MaxLength(60) firstName!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) lastName?: string;

  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;

  @ApiPropertyOptional({ example: '+919820011223' })
  @IsOptional()
  @Matches(/^\+?[0-9\s-]{8,18}$/, { message: 'mobile must be a plausible phone number' })
  mobile?: string;

  @ApiPropertyOptional({ example: '+919820011223' })
  @IsOptional()
  @Matches(/^\+?[0-9\s-]{8,18}$/, { message: 'whatsappNumber must be a plausible phone number' })
  whatsappNumber?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) company?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) state?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) city?: string;

  @ApiPropertyOptional({ enum: ContactType })
  @IsOptional()
  @IsEnum(ContactType)
  contactType?: ContactType;

  @ApiPropertyOptional({ description: 'Permission to send email to this person' })
  @IsOptional()
  @IsBoolean()
  emailConsent?: boolean;

  @ApiPropertyOptional({ description: 'Permission to message this person on WhatsApp' })
  @IsOptional()
  @IsBoolean()
  whatsappConsent?: boolean;

  @ApiPropertyOptional({ description: 'Permission to include them in marketing sends' })
  @IsOptional()
  @IsBoolean()
  marketingConsent?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

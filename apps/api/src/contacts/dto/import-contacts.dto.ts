import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class ImportContactsDto {
  @ApiProperty({
    description:
      'CSV text with a header row. Recognised columns: firstName, lastName, email, mobile, ' +
      'whatsappNumber, company, country, state, city, contactType, emailConsent, ' +
      'whatsappConsent, marketingConsent, tags (pipe separated).',
  })
  @IsString()
  @MaxLength(5_000_000)
  csv!: string;

  @ApiPropertyOptional({ description: 'Update contacts that already exist rather than skipping them' })
  @IsOptional()
  @IsBoolean()
  updateExisting?: boolean;

  @ApiPropertyOptional({ description: 'Add every imported contact to this list' })
  @IsOptional()
  @IsString()
  listId?: string;
}

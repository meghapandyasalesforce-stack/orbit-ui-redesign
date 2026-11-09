import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString, Matches } from 'class-validator';

export class SendWhatsAppDto {
  @ApiProperty({ description: 'An approved WhatsApp template' })
  @IsString()
  templateId!: string;

  @ApiPropertyOptional({ description: 'Number in international form; defaults to the contact’s' })
  @IsOptional()
  @Matches(/^\+?[0-9\s-]{8,18}$/)
  to?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() contactId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() taskId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() campaignId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Positional values for {{1}}, {{2}} … in template order',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  variables?: string[];

  @ApiPropertyOptional() @IsOptional() @IsBoolean() allowDuplicate?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overrideConsent?: boolean;
}

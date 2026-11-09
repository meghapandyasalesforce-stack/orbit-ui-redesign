import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class SendEmailDto {
  @ApiPropertyOptional({ description: 'Recipient address; defaults to the contact’s email' })
  @IsOptional()
  @IsEmail()
  to?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() contactId?: string;
  @ApiPropertyOptional({ description: 'Links the message to a task timeline' })
  @IsOptional()
  @IsString()
  taskId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() campaignId?: string;

  @ApiPropertyOptional({ description: 'Approved template to send' })
  @IsOptional()
  @IsString()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Subject, when not using a template' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  subject?: string;

  @ApiPropertyOptional({ description: 'HTML body, when not using a template' })
  @IsOptional()
  @IsString()
  @MaxLength(200_000)
  html?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  cc?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  bcc?: string[];

  @ApiPropertyOptional({ description: 'Values for the personalisation variables' })
  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Send later instead of now' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({
    description: 'Send even though the same message went to this address today',
  })
  @IsOptional()
  @IsBoolean()
  allowDuplicate?: boolean;

  @ApiPropertyOptional({
    description:
      'Send although the contact has not consented. Use only for a transactional reply they asked for; it is audited.',
  })
  @IsOptional()
  @IsBoolean()
  overrideConsent?: boolean;
}

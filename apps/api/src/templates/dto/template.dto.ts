import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { Channel, TemplateScope, TemplateStatus } from '@prisma/client';
import {
  IsArray,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateTemplateDto {
  @ApiProperty({ enum: Channel }) @IsEnum(Channel) channel!: Channel;

  @ApiProperty({ example: 'Customer Follow-up' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) description?: string;

  @ApiPropertyOptional({ enum: TemplateScope })
  @IsOptional()
  @IsEnum(TemplateScope)
  scope?: TemplateScope;

  @ApiPropertyOptional() @IsOptional() @IsString() projectId?: string;

  // Email
  @ApiPropertyOptional({ example: 'An update on your order, {{FirstName}}' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  subject?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200_000) html?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(50_000) text?: string;

  // WhatsApp
  @ApiPropertyOptional({ example: 'en' }) @IsOptional() @IsString() @MaxLength(10) language?: string;
  @ApiPropertyOptional({ example: 'UTILITY' }) @IsOptional() @IsString() @MaxLength(30) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) headerText?: string;

  @ApiPropertyOptional({ example: 'Hello {{1}}, your order {{2}} has been dispatched.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  bodyText?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) footerText?: string;

  @ApiPropertyOptional({ type: 'array', items: { type: 'object' } })
  @IsOptional()
  @IsArray()
  buttons?: { type: string; text: string }[];

  @ApiPropertyOptional({ enum: TemplateStatus })
  @IsOptional()
  @IsEnum(TemplateStatus)
  status?: TemplateStatus;
}

export class UpdateTemplateDto extends PartialType(
  OmitType(CreateTemplateDto, ['channel', 'scope', 'projectId'] as const),
) {}

export class PreviewTemplateDto {
  @ApiPropertyOptional({ description: 'Values keyed by variable name' })
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Fill the variables from this contact' })
  @IsOptional()
  @IsString()
  contactId?: string;

  @ApiPropertyOptional({ description: 'Fill the task variables from this task' })
  @IsOptional()
  @IsString()
  taskId?: string;
}

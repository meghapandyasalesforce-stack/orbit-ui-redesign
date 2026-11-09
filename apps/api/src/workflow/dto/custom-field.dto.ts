import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomFieldType } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateCustomFieldDto {
  @ApiProperty({ example: 'clientRef', description: 'Stable key used in the task JSON' })
  @IsString()
  @Matches(/^[a-zA-Z][a-zA-Z0-9_]{1,39}$/, {
    message: 'key must start with a letter and contain only letters, digits or underscores',
  })
  key!: string;

  @ApiProperty({ example: 'Client reference' })
  @IsString()
  @MaxLength(60)
  label!: string;

  @ApiProperty({ enum: CustomFieldType })
  @IsEnum(CustomFieldType)
  type!: CustomFieldType;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() position?: number;
  @ApiPropertyOptional({ default: 'TASK' }) @IsOptional() @IsString() entity?: string;
}

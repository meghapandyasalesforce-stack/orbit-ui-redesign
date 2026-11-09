import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StatusCategory } from '@prisma/client';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateStatusDto {
  @ApiProperty({ example: 'IN REVIEW' })
  @IsString()
  @MaxLength(40)
  name!: string;

  @ApiProperty({ enum: StatusCategory })
  @IsEnum(StatusCategory)
  category!: StatusCategory;

  @ApiPropertyOptional({ example: '#5b4b8a' })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;

  @ApiPropertyOptional({ description: 'Omit for an org-wide status' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() position?: number;
}

export class UpdateStatusDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) name?: string;
  @ApiPropertyOptional({ enum: StatusCategory }) @IsOptional() @IsEnum(StatusCategory) category?: StatusCategory;
  @ApiPropertyOptional() @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() position?: number;
  @ApiPropertyOptional({ description: 'Status new issues land in' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

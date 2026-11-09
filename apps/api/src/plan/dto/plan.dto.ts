import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DependencyType, IssueType, Priority } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreatePlanItemDto {
  @ApiProperty() @IsString() projectId!: string;

  @ApiProperty({ example: 'Data extension provisioning' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20000) description?: string;

  @ApiPropertyOptional({ enum: IssueType }) @IsOptional() @IsEnum(IssueType) type?: IssueType;
  @ApiPropertyOptional({ enum: Priority }) @IsOptional() @IsEnum(Priority) priority?: Priority;
  @ApiPropertyOptional() @IsOptional() @IsString() assigneeId?: string;

  @ApiPropertyOptional({ description: 'Group this row under an epic or parent task' })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() startDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueDate?: string;

  @ApiPropertyOptional({
    description: 'Working days. Supply any two of start, end and duration; the third is derived.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationDays?: number;

  @ApiPropertyOptional({ type: [String], description: 'Tasks that must finish first' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dependsOnIds?: string[];
}

export class UpdatePlanItemDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() assigneeId?: string;
  @ApiPropertyOptional({ enum: Priority }) @IsOptional() @IsEnum(Priority) priority?: Priority;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) durationDays?: number;

  @ApiPropertyOptional({ description: 'Move everything downstream by the same amount' })
  @IsOptional()
  @IsBoolean()
  cascade?: boolean;

  @ApiPropertyOptional({ description: 'Allow a date that breaks a dependency' })
  @IsOptional()
  @IsBoolean()
  ignoreDependencies?: boolean;
}

export class AddDependencyDto {
  @ApiProperty({ description: 'The task that must finish first' })
  @IsString()
  predecessorId!: string;

  @ApiProperty({ description: 'The task that waits' })
  @IsString()
  successorId!: string;

  @ApiPropertyOptional({ enum: DependencyType })
  @IsOptional()
  @IsEnum(DependencyType)
  type?: DependencyType;

  @ApiPropertyOptional({ description: 'Working days of slack; negative overlaps them' })
  @IsOptional()
  @IsInt()
  lagDays?: number;
}

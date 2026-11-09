import { ApiPropertyOptional } from '@nestjs/swagger';
import { IssueType, Priority } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsOptional, IsString } from 'class-validator';
import { PaginationQuery } from '../../common/lib/pagination';

const toBool = ({ value }: { value: unknown }) => value === true || value === 'true';

export class ListTasksQuery extends PaginationQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() statusId?: string;
  @ApiPropertyOptional({ description: 'TODO | IN_PROGRESS | DONE | CANCELLED' })
  @IsOptional()
  @IsString()
  statusCategory?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() assigneeId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() reporterId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() sprintId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() labelId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() parentId?: string;

  @ApiPropertyOptional({ enum: IssueType }) @IsOptional() @IsEnum(IssueType) type?: IssueType;
  @ApiPropertyOptional({ enum: Priority }) @IsOptional() @IsEnum(Priority) priority?: Priority;

  @ApiPropertyOptional({ description: 'Matches issue key, title or description' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional() @IsOptional() @IsDateString() dueBefore?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueAfter?: string;

  @ApiPropertyOptional({ description: 'Only tasks assigned to the caller' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  mine?: boolean;

  @ApiPropertyOptional({ description: 'Only open tasks past their due date' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  overdue?: boolean;

  @ApiPropertyOptional({ description: 'Exclude subtasks from the result' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  topLevelOnly?: boolean;

  @ApiPropertyOptional({ description: 'Only issues with no sprint (the backlog)' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  noSprint?: boolean;

  @ApiPropertyOptional({ description: 'rank | dueDate | priority | createdAt | updatedAt' })
  @IsOptional()
  @IsString()
  sort?: string;
}

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/** Page/limit query params shared by every list endpoint. */
export class PaginationQuery {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 200, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 50;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export function toPage<T>(items: T[], total: number, query: PaginationQuery): Page<T> {
  const page = query.page ?? 1;
  const limit = query.limit ?? 50;
  return { items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

export function skipTake(query: PaginationQuery): { skip: number; take: number } {
  const page = query.page ?? 1;
  const limit = query.limit ?? 50;
  return { skip: (page - 1) * limit, take: limit };
}

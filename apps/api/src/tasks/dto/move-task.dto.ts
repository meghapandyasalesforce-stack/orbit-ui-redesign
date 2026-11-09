import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

/**
 * A drag on the board or the backlog. The client sends the neighbours it
 * dropped between rather than an index, so two people dragging at once cannot
 * produce a list that disagrees with itself.
 */
export class MoveTaskDto {
  @ApiPropertyOptional({ description: 'Target status; omit to keep the current one' })
  @IsOptional()
  @IsString()
  statusId?: string;

  @ApiPropertyOptional({ description: 'Target sprint; send null to move to the backlog' })
  @IsOptional()
  @IsString()
  sprintId?: string | null;

  @ApiPropertyOptional({ description: 'Id of the task now above this one' })
  @IsOptional()
  @IsString()
  afterId?: string;

  @ApiPropertyOptional({ description: 'Id of the task now below this one' })
  @IsOptional()
  @IsString()
  beforeId?: string;
}

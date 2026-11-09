import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCommentDto {
  @ApiProperty({ description: 'Rich text. @mentions are parsed out of the body.' })
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  body!: string;

  @ApiPropertyOptional({ description: 'Hidden from viewers and support agents' })
  @IsOptional()
  @IsBoolean()
  isInternal?: boolean;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateLabelDto {
  @ApiProperty({ example: 'integration' })
  @IsString()
  @MaxLength(30)
  name!: string;

  @ApiPropertyOptional({ example: '#2e5a86' })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;
}

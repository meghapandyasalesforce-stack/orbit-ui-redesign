import { ApiProperty } from '@nestjs/swagger';
import { IsEmail } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({ example: 'shubham.tiwari@paarsiv.com' })
  @IsEmail()
  email!: string;
}

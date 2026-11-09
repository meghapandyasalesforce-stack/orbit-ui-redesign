import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConnectionProvider, DataResidency } from '@prisma/client';
import { IsBoolean, IsEnum, IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateConnectionDto {
  @ApiProperty({ example: 'FNP Marketing Cloud' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @ApiProperty({ enum: ConnectionProvider })
  @IsEnum(ConnectionProvider)
  provider!: ConnectionProvider;

  @ApiPropertyOptional({
    description:
      'Non-secret settings. SFMC: authUrl, restBaseUrl, soapBaseUrl, emailDefinitionKey, dePrefix. ' +
      'Sales Cloud: loginUrl, apiVersion, contactObject, activityObject.',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Credentials, encrypted at rest and never returned. SFMC: clientId, clientSecret, ' +
      'accountId, webhookSecret. Sales Cloud: clientId, username, privateKey.',
  })
  @IsOptional()
  @IsObject()
  secrets?: Record<string, string>;
}

export class UpdateConnectionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() config?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Only the fields you send are rotated; the rest are kept' })
  @IsOptional()
  @IsObject()
  secrets?: Record<string, string>;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDisabled?: boolean;
}

export class SetResidencyDto {
  @ApiProperty({ enum: DataResidency })
  @IsEnum(DataResidency)
  dataResidency!: DataResidency;

  @ApiPropertyOptional({ description: 'Required unless residency is NATIVE' })
  @IsOptional()
  @IsString()
  connectionId?: string;
}

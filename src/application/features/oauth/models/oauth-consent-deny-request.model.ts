import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class OAuthConsentDenyRequestModel {
  @ApiProperty({ description: 'The signed authorization request shown on the consent page.' })
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  request: string;
}
